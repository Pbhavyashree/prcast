import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { GitHubClient, GitHubError, parsePullRequestUrl } from "@/server/github";
import { clientIp, problem, rateLimit } from "@/server/http";
import { generate, reserve } from "@/server/walkthroughs";
import { samplePullRequest } from "../../../../fixtures";

export const runtime = "nodejs";

const Body = z.union([z.object({ url: z.string().min(5).max(300) }), z.object({ sample: z.literal(true) })]);

/** Make a walkthrough for a public pull request link, or for the built-in sample. */
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return problem(400, "Paste a GitHub pull request link.");

  let pr;
  let source: "url" | "sample";
  if ("sample" in body.data) {
    pr = samplePullRequest();
    source = "sample";
  } else {
    const ref = parsePullRequestUrl(body.data.url);
    if (!ref) return problem(400, "That isn't a GitHub pull request link. It should look like github.com/owner/repo/pull/123.");
    if (!rateLimit(`url:${clientIp(req)}`, 10, 60 * 60 * 1000)) return problem(429, "You've made 10 walkthroughs in the last hour. Try again later.");
    try {
      pr = await new GitHubClient(process.env.GITHUB_TOKEN ?? null).getPullRequest(ref.owner, ref.repo, ref.number);
    } catch (e) {
      return problem(e instanceof GitHubError && e.status === 404 ? 404 : 502, e instanceof Error ? e.message : "Couldn't reach GitHub.");
    }
    if (!pr.files.some((f) => !f.skipped)) return problem(422, "This pull request has no code changes to narrate.");
    source = "url";
  }

  const db = await getDb();
  const { row, run } = await reserve(db, pr, { source });
  // Narrating takes 10-60 seconds: answer now, keep working after the response.
  if (run) after(() => generate(db, row.id, pr));
  return NextResponse.json({ id: row.id }, { status: run ? 202 : 200 });
}
