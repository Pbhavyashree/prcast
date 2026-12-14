/** One line of a diff, with its line number on each side where it exists. */
export interface DiffLine {
  type: "add" | "del" | "ctx";
  content: string;
  /** Line number in the old file (deleted and context lines). */
  oldLine?: number;
  /** Line number in the new file (added and context lines). */
  newLine?: number;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export type FileStatus = "added" | "modified" | "removed" | "renamed";

export interface DiffFile {
  path: string;
  oldPath?: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  hunks: Hunk[];
  language: string;
  /** Why the file is left out of the narration (lockfile, generated, binary…), if it is. */
  skipped?: string;
}

export interface PullRequest {
  owner: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  author: string;
  baseRef: string;
  headRef: string;
  headSha: string;
  url: string;
  files: DiffFile[];
}

export type SegmentKind = "overview" | "change" | "risk" | "test" | "wrapup";

/** What a narrator proposes. Not trusted until grounded. */
export interface RawSegment {
  kind: SegmentKind;
  title: string;
  narration: string;
  /** Path of the file the segment talks about. Absent for overview/wrap-up. */
  file?: string;
  side?: "new" | "old";
  startLine?: number;
  endLine?: number;
}

export interface RawWalkthrough {
  summary: string;
  riskLevel: "low" | "medium" | "high";
  segments: RawSegment[];
}

/** A segment after grounding: its lines are guaranteed to exist in the diff. */
export interface Segment extends RawSegment {
  id: string;
  /** Number of changed lines inside [startLine, endLine]. */
  changedLines?: number;
}

export interface GroundingReport {
  dropped: { title: string; reason: string }[];
  adjusted: { title: string; reason: string }[];
  /** Share of narratable files that at least one segment points at. */
  fileCoverage: number;
  /** Share of changed lines (in narratable files) inside some segment's range. */
  lineCoverage: number;
}

export interface Walkthrough {
  summary: string;
  riskLevel: "low" | "medium" | "high";
  segments: Segment[];
  report: GroundingReport;
  narrator: string;
}

export interface Narrator {
  readonly name: string;
  narrate(pr: PullRequest): Promise<RawWalkthrough>;
}
