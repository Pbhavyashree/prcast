import { isTestFile } from "./diff";
import type { DiffFile, PullRequest } from "./types";

/**
 * Render a pull request as text for the AI narrator, with every line's number
 * written out so it can point at exact lines:
 *
 *   +  42 │ const token = sign(user)        (added, new line 42)
 *   -  40 │ const token = user.id           (deleted, old line 40)
 *      43 │ return token                    (unchanged, new line 43)
 *
 * Large pull requests are trimmed to a budget, biggest-value files first, and
 * the narrator is told what was left out.
 */
export interface RenderOptions {
  maxChars?: number;
  maxLinesPerFile?: number;
}

export function rankFiles(files: DiffFile[]): DiffFile[] {
  // Source before tests before config/docs; bigger changes first within a group.
  const group = (f: DiffFile) => (isTestFile(f.path) ? 1 : /\.(md|json|ya?ml|toml|txt)$/.test(f.path) ? 2 : 0);
  return [...files].sort((a, b) => group(a) - group(b) || b.additions + b.deletions - (a.additions + a.deletions));
}

export function renderFile(file: DiffFile, maxLines: number): { text: string; truncated: boolean } {
  const head = `### ${file.path} (${file.status}${file.oldPath ? ` from ${file.oldPath}` : ""}, +${file.additions} -${file.deletions})`;
  const out: string[] = [head];
  let count = 0;
  let truncated = false;
  for (const h of file.hunks) {
    if (count >= maxLines) {
      truncated = true;
      break;
    }
    out.push(h.header);
    for (const l of h.lines) {
      if (count >= maxLines) {
        truncated = true;
        break;
      }
      const n = l.type === "del" ? l.oldLine : l.newLine;
      const mark = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
      out.push(`${mark}${String(n).padStart(5)} │ ${l.content}`);
      count++;
    }
  }
  if (truncated) out.push(`… (rest of this file's diff omitted)`);
  return { text: out.join("\n"), truncated };
}

export function renderPullRequest(pr: PullRequest, opts: RenderOptions = {}): { text: string; included: string[]; omitted: string[] } {
  const maxChars = opts.maxChars ?? 120_000;
  const maxLinesPerFile = opts.maxLinesPerFile ?? 400;
  const parts: string[] = [
    `Pull request #${pr.number} in ${pr.owner}/${pr.repo}: ${pr.title}`,
    `Author: ${pr.author}. Merging ${pr.headRef} into ${pr.baseRef}.`,
    pr.body.trim() ? `Description:\n${pr.body.trim().slice(0, 3000)}` : "No description.",
    "",
  ];
  const skipped = pr.files.filter((f) => f.skipped);
  const included: string[] = [];
  const omitted: string[] = [];
  let used = parts.join("\n").length;

  for (const f of rankFiles(pr.files.filter((f) => !f.skipped))) {
    const { text } = renderFile(f, maxLinesPerFile);
    if (used + text.length > maxChars) {
      omitted.push(f.path);
      continue;
    }
    parts.push(text, "");
    used += text.length + 1;
    included.push(f.path);
  }
  if (skipped.length) parts.push(`Not shown (not worth narrating): ${skipped.map((f) => `${f.path} (${f.skipped})`).join(", ")}`);
  if (omitted.length) parts.push(`Not shown (over the size budget): ${omitted.join(", ")}`);
  return { text: parts.join("\n"), included, omitted };
}
