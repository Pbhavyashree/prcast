import { describe, expect, it } from "vitest";
import { ground } from "@/core/ground";
import type { RawSegment } from "@/core/types";
import { samplePullRequest } from "../fixtures";

const pr = samplePullRequest();
const run = (segments: RawSegment[]) => ground(pr, { summary: "s", riskLevel: "low", segments }, "test");
const change = (over: Partial<RawSegment>): RawSegment => ({ kind: "change", title: "t", narration: "Here we go.", file: "src/routes/auth.ts", side: "new", startLine: 9, endLine: 14, ...over });

describe("ground", () => {
  it("keeps a segment that points at changed lines", () => {
    const w = run([change({})]);
    expect(w.segments).toHaveLength(1);
    expect(w.segments[0]).toMatchObject({ id: "s1", startLine: 9, endLine: 14 });
    expect(w.segments[0]!.changedLines).toBeGreaterThan(0);
  });

  it("drops a file that isn't in the pull request", () => {
    const w = run([change({ file: "src/billing.ts" })]);
    expect(w.segments).toHaveLength(0);
    expect(w.report.dropped[0]!.reason).toMatch(/not in this pull request/);
  });

  it("drops lines outside the diff and lines with no changes", () => {
    const w = run([change({ startLine: 200, endLine: 210 }), change({ title: "ctx only", startLine: 1, endLine: 2 })]);
    expect(w.segments).toHaveLength(0);
    expect(w.report.dropped.map((d) => d.reason)).toEqual([
      expect.stringMatching(/not in the diff/),
      expect.stringMatching(/contain no changes/),
    ]);
  });

  it("clamps an over-wide range to what the diff shows", () => {
    const w = run([change({ startLine: 5, endLine: 90 })]);
    expect(w.segments[0]!.endLine).toBeLessThanOrEqual(23);
    expect(w.report.adjusted).toHaveLength(1);
  });

  it("refuses to narrate lockfiles", () => {
    const w = run([change({ file: "package-lock.json", startLine: 1, endLine: 1 })]);
    expect(w.report.dropped[0]!.reason).toMatch(/lockfile/);
  });

  it("handles deleted lines on the old side", () => {
    const w = run([change({ side: "old", startLine: 13, endLine: 13 })]);
    expect(w.segments[0]).toMatchObject({ side: "old", startLine: 13 });
  });

  it("accepts a/ b/ prefixes and fills missing ranges with the first changed block", () => {
    const w = run([change({ file: "b/src/rateLimit.ts", startLine: undefined, endLine: undefined })]);
    expect(w.segments[0]).toMatchObject({ file: "src/rateLimit.ts", startLine: 1 });
  });

  it("orders overview first and wrap-up last", () => {
    const w = run([
      { kind: "wrapup", title: "Wrap", narration: "Done." },
      change({}),
      { kind: "overview", title: "Overview", narration: "Hi." },
    ]);
    expect(w.segments.map((s) => s.kind)).toEqual(["overview", "change", "wrapup"]);
  });

  it("trims very long narration at a sentence end", () => {
    const long = "This sentence is long enough. ".repeat(40);
    const w = run([change({ narration: long })]);
    expect(w.segments[0]!.narration.length).toBeLessThanOrEqual(600);
    expect(w.segments[0]!.narration.endsWith(".")).toBe(true);
  });

  it("measures coverage", () => {
    const w = run([change({ file: "src/rateLimit.ts", startLine: 1, endLine: 22 })]);
    expect(w.report.fileCoverage).toBeCloseTo(1 / 5);
    expect(w.report.lineCoverage).toBeGreaterThan(0.3);
  });
});
