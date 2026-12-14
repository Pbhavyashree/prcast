import { and, desc, eq } from "drizzle-orm";
import { buildWalkthrough } from "@/core/pipeline";
import type { Narrator, PullRequest, Walkthrough } from "@/core/types";
import type { Db } from "@/db/client";
import { walkthroughs } from "@/db/schema";

export type WalkthroughRow = typeof walkthroughs.$inferSelect;

/** A walkthrough stuck in "pending" longer than this is assumed lost (server restarted) and redone. */
const STALE_PENDING_MS = 5 * 60 * 1000;

/**
 * Reserve a walkthrough for this exact commit. Returns the row and whether the
 * caller should generate it now. Idempotent: GitHub retries webhooks, and two
 * people may paste the same link at once.
 */
export async function reserve(
  db: Db,
  pr: PullRequest,
  meta: { source: "app" | "url" | "sample"; installationId?: number },
  now = new Date(),
): Promise<{ row: WalkthroughRow; run: boolean }> {
  const key = and(eq(walkthroughs.owner, pr.owner), eq(walkthroughs.repo, pr.repo), eq(walkthroughs.prNumber, pr.number), eq(walkthroughs.headSha, pr.headSha));
  const inserted = await db
    .insert(walkthroughs)
    .values({
      source: meta.source,
      owner: pr.owner,
      repo: pr.repo,
      prNumber: pr.number,
      headSha: pr.headSha,
      title: pr.title,
      status: "pending",
      installationId: meta.installationId ?? null,
      pr,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return { row: inserted[0], run: true };

  const [existing] = await db.select().from(walkthroughs).where(key);
  if (!existing) throw new Error("walkthrough row vanished");
  const stale = existing.status === "pending" && now.getTime() - existing.updatedAt.getTime() > STALE_PENDING_MS;
  if (existing.status === "failed" || stale) {
    const [row] = await db.update(walkthroughs).set({ status: "pending", error: null, updatedAt: now, pr }).where(eq(walkthroughs.id, existing.id)).returning();
    return { row: row!, run: true };
  }
  return { row: existing, run: false };
}

export async function generate(db: Db, id: string, pr: PullRequest, narrator?: Narrator): Promise<Walkthrough | null> {
  const started = Date.now();
  try {
    const walkthrough = await buildWalkthrough(pr, narrator);
    await db
      .update(walkthroughs)
      .set({ status: "ready", walkthrough, durationMs: Date.now() - started, updatedAt: new Date() })
      .where(eq(walkthroughs.id, id));
    return walkthrough;
  } catch (e) {
    await db
      .update(walkthroughs)
      .set({ status: "failed", error: e instanceof Error ? e.message : String(e), updatedAt: new Date() })
      .where(eq(walkthroughs.id, id));
    return null;
  }
}

export async function getWalkthrough(db: Db, id: string) {
  return (await db.select().from(walkthroughs).where(eq(walkthroughs.id, id)))[0] ?? null;
}

export async function recentPublic(db: Db, limit = 6) {
  return db
    .select({ id: walkthroughs.id, owner: walkthroughs.owner, repo: walkthroughs.repo, prNumber: walkthroughs.prNumber, title: walkthroughs.title, createdAt: walkthroughs.createdAt })
    .from(walkthroughs)
    .where(and(eq(walkthroughs.status, "ready"), eq(walkthroughs.source, "url")))
    .orderBy(desc(walkthroughs.createdAt))
    .limit(limit);
}

/** Spoken length at about 150 words per minute. */
export function estimateSeconds(w: Walkthrough): number {
  const words = w.segments.reduce((n, s) => n + s.narration.split(/\s+/).length, 0);
  return Math.max(10, Math.round((words / 150) * 60));
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min ${s ? `${s} s` : ""}`.trim() : `${s} s`;
}
