import { createHmac, createSign, timingSafeEqual } from "node:crypto";
import { makeFile, parseHunks } from "@/core/diff";
import type { DiffFile, FileStatus, PullRequest } from "@/core/types";

/**
 * The slice of the GitHub REST API PRcast needs, with an injectable fetch so
 * it can be tested without the network.
 */

export const COMMENT_MARKER = "<!-- prcast:walkthrough -->";
const API = "https://api.github.com";

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class GitHubClient {
  constructor(
    private token: string | null,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(path.startsWith("http") ? path : `${API}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "prcast",
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const msg =
        res.status === 404
          ? "Pull request not found. It may be private: install the PRcast GitHub App to use it on private repositories."
          : res.status === 403 && /rate limit/i.test(text)
            ? "GitHub's rate limit for anonymous requests was reached. Try again in an hour, or set GITHUB_TOKEN."
            : `GitHub ${method} ${path} failed with ${res.status}`;
      throw new GitHubError(msg, res.status);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  /** Follow pagination for list endpoints (100 per page, capped). */
  async list<T>(path: string, maxPages = 10): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const items = await this.request<T[]>("GET", `${path}${sep}per_page=100&page=${page}`);
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  async getPullRequest(owner: string, repo: string, number: number): Promise<PullRequest> {
    const pr = await this.request<{
      title: string;
      body: string | null;
      user: { login: string } | null;
      base: { ref: string };
      head: { ref: string; sha: string };
      html_url: string;
    }>("GET", `/repos/${owner}/${repo}/pulls/${number}`);
    const files = await this.list<{
      filename: string;
      previous_filename?: string;
      status: string;
      patch?: string;
      additions: number;
      deletions: number;
    }>(`/repos/${owner}/${repo}/pulls/${number}/files`, 30);

    return {
      owner,
      repo,
      number,
      title: pr.title,
      body: pr.body ?? "",
      author: pr.user?.login ?? "unknown",
      baseRef: pr.base.ref,
      headRef: pr.head.ref,
      headSha: pr.head.sha,
      url: pr.html_url,
      files: files.map((f) => toDiffFile(f)),
    };
  }

  /** Create the walkthrough comment, or update ours if it's already there (one comment per PR, not one per push). */
  async upsertComment(owner: string, repo: string, number: number, body: string): Promise<"created" | "updated"> {
    const comments = await this.list<{ id: number; body?: string; user?: { type?: string } }>(`/repos/${owner}/${repo}/issues/${number}/comments`);
    const ours = comments.find((c) => c.body?.includes(COMMENT_MARKER) && c.user?.type === "Bot");
    if (ours) {
      await this.request("PATCH", `/repos/${owner}/${repo}/issues/comments/${ours.id}`, { body });
      return "updated";
    }
    await this.request("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, { body });
    return "created";
  }
}

const STATUS: Record<string, FileStatus> = { added: "added", removed: "removed", renamed: "renamed", modified: "modified", changed: "modified", copied: "added" };

export function toDiffFile(f: { filename: string; previous_filename?: string; status: string; patch?: string; additions: number; deletions: number }): DiffFile {
  const file = makeFile({
    path: f.filename,
    oldPath: f.previous_filename,
    status: STATUS[f.status] ?? "modified",
    hunks: f.patch ? parseHunks(f.patch) : [],
    // GitHub leaves out `patch` for binary files and very large diffs.
    tooLarge: !f.patch && f.additions + f.deletions > 0,
    binary: !f.patch && f.additions + f.deletions === 0 && f.status !== "renamed",
  });
  return file;
}

/** Parse "https://github.com/owner/repo/pull/123" (and "owner/repo#123"). */
export function parsePullRequestUrl(input: string): { owner: string; repo: string; number: number } | null {
  const s = input.trim();
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/i.exec(s);
  const short = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(s);
  const m = url ?? short;
  if (!m) return null;
  return { owner: m[1]!, repo: m[2]!.replace(/\.git$/, ""), number: Number(m[3]) };
}

// ---------- GitHub App authentication ----------

const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

/** A short-lived JWT that authenticates as the GitHub App itself (RS256, 9 minutes). */
export function appJwt(appId: string, privateKeyPem: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000) - 60; // allow for clock drift
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 9 * 60, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKeyPem);
  return `${header}.${payload}.${b64url(signature)}`;
}

/** Installation tokens last an hour; cache them until shortly before they expire. */
export class InstallationTokens {
  private cache = new Map<number, { token: string; expiresAt: number }>();

  constructor(
    private appId: string,
    private privateKey: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async get(installationId: number, now = Date.now()): Promise<string> {
    const hit = this.cache.get(installationId);
    if (hit && hit.expiresAt - 60_000 > now) return hit.token;
    const app = new GitHubClient(appJwt(this.appId, this.privateKey, now), this.fetchImpl);
    const res = await app.request<{ token: string; expires_at: string }>("POST", `/app/installations/${installationId}/access_tokens`);
    this.cache.set(installationId, { token: res.token, expiresAt: Date.parse(res.expires_at) });
    return res.token;
  }
}

/** Verify X-Hub-Signature-256 over the raw request body. */
export function verifyWebhookSignature(secret: string, rawBody: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function githubAppFromEnv(): InstallationTokens | null {
  const id = process.env.GITHUB_APP_ID;
  const key = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n");
  return id && key ? new InstallationTokens(id, key) : null;
}
