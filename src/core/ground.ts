import { changedLines, visibleLines } from "./diff";
import type { DiffFile, GroundingReport, PullRequest, RawWalkthrough, Segment, Walkthrough } from "./types";

/**
 * The trust layer. A narrator (AI or not) proposes segments that point at
 * lines of code. Before anything is played to a reviewer:
 *   - the file must be in the pull request and not skipped;
 *   - the line range must be visible in the diff on that side, and is clamped to it;
 *   - the range must contain at least one changed line, so the narration never
 *     "walks through" code the pull request didn't touch;
 *   - narration is trimmed to a speakable length.
 * Everything dropped or adjusted is recorded, so it can be measured and shown.
 */

const MAX_NARRATION = 600;
const MAX_SEGMENTS = 24;

function clampToVisible(file: DiffFile, side: "new" | "old", start: number, end: number) {
  const visible = [...visibleLines(file, side)].sort((a, b) => a - b);
  if (!visible.length) return null;
  const inRange = visible.filter((n) => n >= start && n <= end);
  if (inRange.length) return { start: inRange[0]!, end: inRange.at(-1)! };
  return null;
}

function trimNarration(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= MAX_NARRATION) return t;
  const cut = t.slice(0, MAX_NARRATION);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return lastStop > 200 ? cut.slice(0, lastStop + 1) : `${cut.trimEnd()}…`;
}

function findFile(pr: PullRequest, path: string): DiffFile | undefined {
  const norm = path.replace(/^\.?\//, "").replace(/^[ab]\//, "");
  return pr.files.find((f) => f.path === norm) ?? pr.files.find((f) => f.oldPath === norm);
}

export function ground(pr: PullRequest, raw: RawWalkthrough, narrator: string): Walkthrough {
  const dropped: GroundingReport["dropped"] = [];
  const adjusted: GroundingReport["adjusted"] = [];
  const segments: Segment[] = [];

  for (const s of raw.segments) {
    const base = { ...s, title: s.title.trim() || "Untitled", narration: trimNarration(s.narration) };
    if (!base.narration) {
      dropped.push({ title: base.title, reason: "empty narration" });
      continue;
    }
    if (!s.file) {
      if (s.kind === "overview" || s.kind === "wrapup") {
        segments.push({ ...base, file: undefined, side: undefined, startLine: undefined, endLine: undefined, id: "" });
      } else {
        dropped.push({ title: base.title, reason: "no file given" });
      }
      continue;
    }

    const file = findFile(pr, s.file);
    if (!file) {
      dropped.push({ title: base.title, reason: `file ${s.file} is not in this pull request` });
      continue;
    }
    if (file.skipped) {
      dropped.push({ title: base.title, reason: `${file.path} is a ${file.skipped}` });
      continue;
    }
    const side = s.side ?? (file.status === "removed" ? "old" : "new");
    let start = s.startLine ?? 0;
    let end = s.endLine ?? start;
    if (start > end) [start, end] = [end, start];
    if (!s.startLine) {
      // No lines given: use the first changed block of the file.
      const changed = [...changedLines(file, side)].sort((a, b) => a - b);
      if (!changed.length) {
        dropped.push({ title: base.title, reason: `no changed lines on the ${side} side of ${file.path}` });
        continue;
      }
      start = changed[0]!;
      end = changed[0]!;
      for (const n of changed) if (n === end + 1 || n === end) end = n;
      adjusted.push({ title: base.title, reason: "no line range given; used the first changed block" });
    }
    const clamped = clampToVisible(file, side, start, end);
    if (!clamped) {
      dropped.push({ title: base.title, reason: `lines ${start}-${end} of ${file.path} are not in the diff` });
      continue;
    }
    if (clamped.start !== start || clamped.end !== end) {
      adjusted.push({ title: base.title, reason: `range ${start}-${end} trimmed to the visible diff, ${clamped.start}-${clamped.end}` });
    }
    const changed = changedLines(file, side);
    const changedInRange = [...changed].filter((n) => n >= clamped.start && n <= clamped.end).length;
    if (changedInRange === 0) {
      dropped.push({ title: base.title, reason: `lines ${clamped.start}-${clamped.end} of ${file.path} contain no changes` });
      continue;
    }
    segments.push({ ...base, file: file.path, side, startLine: clamped.start, endLine: clamped.end, changedLines: changedInRange, id: "" });
  }

  // Overview first, wrap-up last; at most one of each.
  const overview = segments.find((s) => s.kind === "overview");
  const wrapup = [...segments].reverse().find((s) => s.kind === "wrapup");
  let middle = segments.filter((s) => s.kind !== "overview" && s.kind !== "wrapup");
  if (middle.length > MAX_SEGMENTS) {
    for (const s of middle.slice(MAX_SEGMENTS)) dropped.push({ title: s.title, reason: "over the segment limit" });
    middle = middle.slice(0, MAX_SEGMENTS);
  }
  const ordered = [...(overview ? [overview] : []), ...middle, ...(wrapup ? [wrapup] : [])].map((s, i) => ({ ...s, id: `s${i + 1}` }));

  return { summary: raw.summary.trim(), riskLevel: raw.riskLevel, segments: ordered, report: coverage(pr, ordered, dropped, adjusted), narrator };
}

function coverage(pr: PullRequest, segments: Segment[], dropped: GroundingReport["dropped"], adjusted: GroundingReport["adjusted"]): GroundingReport {
  const files = pr.files.filter((f) => !f.skipped && f.additions + f.deletions > 0);
  const touched = new Set(segments.filter((s) => s.file).map((s) => s.file));
  let total = 0;
  let covered = 0;
  for (const f of files) {
    for (const side of ["new", "old"] as const) {
      const ranges = segments.filter((s) => s.file === f.path && s.side === side);
      for (const n of changedLines(f, side)) {
        total++;
        if (ranges.some((r) => n >= r.startLine! && n <= r.endLine!)) covered++;
      }
    }
  }
  return {
    dropped,
    adjusted,
    fileCoverage: files.length ? files.filter((f) => touched.has(f.path)).length / files.length : 1,
    lineCoverage: total ? covered / total : 1,
  };
}
