import { after, NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { handlePullRequestEvent, type PullRequestEvent } from "@/server/app-events";
import { githubAppFromEnv, verifyWebhookSignature } from "@/server/github";
import { problem } from "@/server/http";

export const runtime = "nodejs";

/** GitHub App webhook. Answers fast (GitHub waits at most 10 s) and narrates afterwards. */
export async function POST(req: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  const tokens = githubAppFromEnv();
  if (!secret || !tokens) return problem(503, "The GitHub App isn't configured on this server.");

  const raw = await req.text();
  if (!verifyWebhookSignature(secret, raw, req.headers.get("x-hub-signature-256"))) return problem(401, "Invalid signature.");

  const event = req.headers.get("x-github-event");
  if (event === "ping") return NextResponse.json({ ok: true, pong: true });
  if (event !== "pull_request") return NextResponse.json({ ok: true, ignored: event });

  const payload = JSON.parse(raw) as PullRequestEvent;
  const appUrl = process.env.APP_URL ?? new URL(req.url).origin;
  after(async () => {
    try {
      const result = await handlePullRequestEvent(await getDb(), payload, { tokenFor: (id) => tokens.get(id), appUrl });
      console.log(`[webhook] ${payload.repository.owner.login}/${payload.repository.name}#${payload.pull_request.number} ${payload.action}: ${result}`);
    } catch (e) {
      console.error("[webhook] failed", e);
    }
  });
  return NextResponse.json({ ok: true }, { status: 202 });
}
