import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { PullRequest, Walkthrough } from "../core/types";

/**
 * One row per (repository, pull request, head commit). A new push gets a new
 * walkthrough; the same commit is never narrated twice.
 */
export const walkthroughs = pgTable(
  "walkthroughs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    source: text("source").notNull(), // "app" | "url" | "sample"
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    headSha: text("head_sha").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull(), // "pending" | "ready" | "failed"
    error: text("error"),
    installationId: integer("installation_id"),
    pr: jsonb("pr").$type<PullRequest>(),
    walkthrough: jsonb("walkthrough").$type<Walkthrough>(),
    durationMs: integer("duration_ms"),
  },
  (t) => [uniqueIndex("walkthroughs_commit_idx").on(t.owner, t.repo, t.prNumber, t.headSha), index("walkthroughs_recent_idx").on(t.createdAt)],
);
