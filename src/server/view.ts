import { createHash } from "node:crypto";
import { codeToTokens, type BundledLanguage } from "shiki";
import type { DiffFile, Walkthrough } from "@/core/types";
import type { WalkthroughRow } from "./walkthroughs";
import { estimateSeconds } from "./walkthroughs";

/** One rendered diff row: [text, light colour, dark colour] tokens. */
export interface Row {
  t: "add" | "del" | "ctx" | "gap";
  o?: number;
  n?: number;
  tok: [string, string, string][];
}

export interface PlayerFile {
  path: string;
  status: DiffFile["status"];
  additions: number;
  deletions: number;
  skipped?: string;
  /** Rows only for files a chapter points at. */
  rows?: Row[];
  /** GitHub "files changed" anchor, e.g. https://github.com/o/r/pull/1/files#diff-<hash> */
  githubAnchor: string;
}

export interface PlayerData {
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  baseRef: string;
  headRef: string;
  url: string;
  additions: number;
  deletions: number;
  walkthrough: Walkthrough;
  files: PlayerFile[];
  seconds: number;
}

const KNOWN = new Set([
  "typescript", "tsx", "javascript", "jsx", "python", "java", "kotlin", "go", "rust", "ruby", "php", "csharp", "c", "cpp", "swift",
  "scala", "sql", "json", "yaml", "toml", "markdown", "html", "css", "scss", "bash", "xml", "dockerfile", "hcl", "graphql", "vue", "svelte", "makefile",
]);

async function rowsFor(file: DiffFile): Promise<Row[]> {
  const lines = file.hunks.flatMap((h) => h.lines);
  const lang = (KNOWN.has(file.language) ? file.language : "text") as BundledLanguage | "text";
  let tokens: [string, string, string][][];
  try {
    const result = await codeToTokens(lines.map((l) => l.content).join("\n"), {
      lang,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
    });
    tokens = result.tokens.map((line) =>
      line.map((t) => {
        const style = (t.htmlStyle ?? {}) as Record<string, string>;
        return [t.content, style["--shiki-light"] ?? "", style["--shiki-dark"] ?? ""] as [string, string, string];
      }),
    );
  } catch {
    tokens = lines.map((l) => [[l.content, "", ""]]);
  }

  const rows: Row[] = [];
  let k = 0;
  file.hunks.forEach((h, hi) => {
    if (hi > 0 || h.oldStart > 1 || h.newStart > 1) rows.push({ t: "gap", tok: [[h.header.replace(/^@@[^@]+@@\s?/, ""), "", ""]] });
    for (const l of h.lines) {
      rows.push({ t: l.type, o: l.oldLine, n: l.newLine, tok: tokens[k] ?? [[l.content, "", ""]] });
      k++;
    }
  });
  return rows;
}

export async function playerData(row: WalkthroughRow): Promise<PlayerData | null> {
  const pr = row.pr;
  const walkthrough = row.walkthrough;
  if (!pr || !walkthrough) return null;
  const referenced = new Set(walkthrough.segments.map((s) => s.file).filter(Boolean));
  const files: PlayerFile[] = await Promise.all(
    pr.files.map(async (f) => ({
      path: f.path,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      skipped: f.skipped,
      rows: referenced.has(f.path) ? await rowsFor(f) : undefined,
      githubAnchor: `${pr.url}/files#diff-${createHash("sha256").update(f.path).digest("hex")}`,
    })),
  );
  return {
    id: row.id,
    owner: pr.owner,
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    author: pr.author,
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    url: pr.url,
    additions: pr.files.reduce((n, f) => n + f.additions, 0),
    deletions: pr.files.reduce((n, f) => n + f.deletions, 0),
    walkthrough,
    files,
    seconds: estimateSeconds(walkthrough),
  };
}
