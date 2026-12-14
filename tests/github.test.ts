import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { HeuristicNarrator } from "@/core/narrators/heuristic";
import { createTestDb, type Db } from "@/db/client";
import { walkthroughs } from "@/db/schema";
import { commentBody, handlePullRequestEvent, type PullRequestEvent } from "@/server/app-events";
import { appJwt, COMMENT_MARKER, GitHubClient, InstallationTokens, parsePullRequestUrl, toDiffFile, verifyWebhookSignature } from "@/server/github";
import { reserve } from "@/server/walkthroughs";
import { samplePullRequest } from "../fixtures";

describe("parsePullRequestUrl", () => {
  it.each([
    ["https://github.com/vercel/next.js/pull/71234", { owner: "vercel", repo: "next.js", number: 71234 }],
    ["github.com/a/b/pull/7/files", { owner: "a", repo: "b", number: 7 }],
    ["octo/repo#12", { owner: "octo", repo: "repo", number: 12 }],
  ])("%s", (url, expected) => expect(parsePullRequestUrl(url)).toEqual(expected));

  it("rejects other links", () => {
    expect(parsePullRequestUrl("https://gitlab.com/a/b/-/merge_requests/1")).toBeNull();
  });
});

describe("webhook signature", () => {
  const body = '{"action":"opened"}';
  const sig = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
  it("accepts a correct signature and rejects anything else", () => {
    expect(verifyWebhookSignature("s3cret", body, sig)).toBe(true);
    expect(verifyWebhookSignature("wrong", body, sig)).toBe(false);
    expect(verifyWebhookSignature("s3cret", body + " ", sig)).toBe(false);
    expect(verifyWebhookSignature("s3cret", body, null)).toBe(false);
  });
});

describe("GitHub App auth", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

  it("signs a valid RS256 JWT with the app id", () => {
    const jwt = appJwt("12345", pem, Date.UTC(2026, 0, 1));
    const [h, p, s] = jwt.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, "base64url"))).toBe(true);
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
    expect(payload.iss).toBe("12345");
    expect(payload.exp - payload.iat).toBe(540);
  });

  it("caches installation tokens until shortly before they expire", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ token: `t${calls}`, expires_at: new Date(Date.UTC(2026, 0, 1, 1)).toISOString() }), { status: 201 });
    }) as unknown as typeof fetch;
    const tokens = new InstallationTokens("1", pem, fakeFetch);
    expect(await tokens.get(9, Date.UTC(2026, 0, 1, 0, 0))).toBe("t1");
    expect(await tokens.get(9, Date.UTC(2026, 0, 1, 0, 30))).toBe("t1");
    expect(await tokens.get(9, Date.UTC(2026, 0, 1, 0, 59, 30))).toBe("t2");
  });
});

describe("toDiffFile", () => {
  it("marks files GitHub sent without a patch", () => {
    expect(toDiffFile({ filename: "huge.ts", status: "modified", additions: 9000, deletions: 0 }).skipped).toBe("diff too large to display");
    expect(toDiffFile({ filename: "logo.png", status: "added", additions: 0, deletions: 0 }).skipped).toBe("binary file");
  });
});

/** A tiny fake of the GitHub API, backed by the sample pull request. */
function fakeGitHub(opts: { headSha: () => string }) {
  const pr = samplePullRequest();
  const comments: { id: number; body: string; user: { type: string } }[] = [];
  const log: string[] = [];
  const toPatch = (f: (typeof pr.files)[number]) =>
    f.hunks.map((h) => [h.header, ...h.lines.map((l) => (l.type === "add" ? "+" : l.type === "del" ? "-" : " ") + l.content)].join("\n")).join("\n");

  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const method = init?.method ?? "GET";
    log.push(`${method} ${u.pathname}`);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.pathname === "/repos/acme/api/pulls/482")
      return json({ title: pr.title, body: pr.body, user: { login: "dev" }, base: { ref: "main" }, head: { ref: "x", sha: opts.headSha() }, html_url: pr.url });
    if (u.pathname === "/repos/acme/api/pulls/482/files")
      return json(u.searchParams.get("page") === "1" ? pr.files.map((f) => ({ filename: f.path, status: f.status, patch: toPatch(f), additions: f.additions, deletions: f.deletions })) : []);
    if (u.pathname === "/repos/acme/api/issues/482/comments" && method === "GET") return json(u.searchParams.get("page") === "1" ? comments : []);
    if (u.pathname === "/repos/acme/api/issues/482/comments" && method === "POST") {
      comments.push({ id: comments.length + 1, body: JSON.parse(String(init!.body)).body, user: { type: "Bot" } });
      return json({}, 201);
    }
    const patch = /^\/repos\/acme\/api\/issues\/comments\/(\d+)$/.exec(u.pathname);
    if (patch && method === "PATCH") {
      comments.find((c) => c.id === Number(patch[1]))!.body = JSON.parse(String(init!.body)).body;
      return json({});
    }
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { fetchImpl, comments, log };
}

describe("handlePullRequestEvent", () => {
  let db: Db;
  let sha = "aaa";
  const event = (action = "opened", draft = false): PullRequestEvent => ({
    action,
    installation: { id: 77 },
    repository: { name: "api", owner: { login: "acme" } },
    pull_request: { number: 482, draft, head: { sha } },
  });

  beforeEach(async () => {
    db = await createTestDb();
    sha = "aaa";
  });

  it("narrates the PR and posts one comment, updated (not duplicated) on the next push", async () => {
    const gh = fakeGitHub({ headSha: () => sha });
    const deps = { tokenFor: async () => "inst-token", appUrl: "https://prcast.example", narrator: new HeuristicNarrator(), fetchImpl: gh.fetchImpl };

    expect(await handlePullRequestEvent(db, event(), deps)).toBe("commented");
    expect(gh.comments).toHaveLength(1);
    expect(gh.comments[0]!.body).toContain(COMMENT_MARKER);
    expect(gh.comments[0]!.body).toMatch(/https:\/\/prcast\.example\/w\/[0-9a-f-]{36}/);

    // GitHub retries the same delivery: no second walkthrough, no second comment.
    expect(await handlePullRequestEvent(db, event(), deps)).toBe("duplicate");

    // A new push: new walkthrough, same comment edited in place.
    sha = "bbb";
    expect(await handlePullRequestEvent(db, event("synchronize"), deps)).toBe("commented");
    expect(gh.comments).toHaveLength(1);
    expect(gh.log.filter((l) => l.startsWith("PATCH"))).toHaveLength(1);
    expect(await db.select().from(walkthroughs)).toHaveLength(2);
  });

  it("ignores drafts, closed PRs and events without an installation", async () => {
    const deps = { tokenFor: async () => "t", appUrl: "https://x", narrator: new HeuristicNarrator() };
    expect(await handlePullRequestEvent(db, event("opened", true), deps)).toBe("skipped");
    expect(await handlePullRequestEvent(db, event("closed"), deps)).toBe("skipped");
    expect(await handlePullRequestEvent(db, { ...event(), installation: undefined }, deps)).toBe("skipped");
  });

  it("explains a private or missing repo clearly", async () => {
    const gh = new GitHubClient(null, (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch);
    await expect(gh.getPullRequest("a", "b", 1)).rejects.toThrow(/install the PRcast GitHub App/);
  });
});

describe("reserve", () => {
  it("retries a stale pending walkthrough after a crash", async () => {
    const db = await createTestDb();
    const pr = samplePullRequest();
    const first = await reserve(db, pr, { source: "url" }, new Date("2026-01-01T10:00:00Z"));
    expect(first.run).toBe(true);
    expect((await reserve(db, pr, { source: "url" }, new Date("2026-01-01T10:01:00Z"))).run).toBe(false);
    expect((await reserve(db, pr, { source: "url" }, new Date(Date.now() + 10 * 60 * 1000))).run).toBe(true);
  });
});

describe("commentBody", () => {
  it("summarises duration, chapters and risk", async () => {
    const { ground } = await import("@/core/ground");
    const pr = samplePullRequest();
    const w = ground(pr, await new HeuristicNarrator().narrate(pr), "heuristic");
    const body = commentBody(w, "https://x/w/1");
    expect(body).toContain("[Listen to this pull request](https://x/w/1)");
    expect(body).toContain("review risk: 🔴 high");
    expect(body).toContain("⚠️");
  });
});
