import type { DiffFile, DiffLine, FileStatus, Hunk } from "./types";

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/**
 * Parse the hunks of ONE file's patch, as GitHub's "list pull request files"
 * API returns it in `patch` (no `diff --git` header, starts at the first @@).
 */
export function parseHunks(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of patch.split("\n")) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      current = {
        header: raw,
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      hunks.push(current);
      oldLine = current.oldStart;
      newLine = current.newStart;
      continue;
    }
    if (!current) continue;
    if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
    const marker = raw[0];
    const content = raw.slice(1);
    let line: DiffLine;
    if (marker === "+") line = { type: "add", content, newLine: newLine++ };
    else if (marker === "-") line = { type: "del", content, oldLine: oldLine++ };
    else if (marker === " " || raw === "") line = { type: "ctx", content, oldLine: oldLine++, newLine: newLine++ };
    else continue;
    current.lines.push(line);
  }
  // A trailing empty string from a final "\n" is not a context line.
  for (const h of hunks) {
    const last = h.lines.at(-1);
    if (last && last.type === "ctx" && last.content === "" && countSide(h, "new") > h.newLines) h.lines.pop();
  }
  return hunks;
}

function countSide(h: Hunk, side: "old" | "new") {
  return h.lines.filter((l) => l.type === "ctx" || l.type === (side === "new" ? "add" : "del")).length;
}

/** Parse a full unified diff (`git diff`, a `.diff` URL) into files. */
export function parseUnifiedDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  const chunks = diff.split(/^diff --git /m).filter((c) => c.trim());
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const head = /^a\/(.+?) b\/(.+)$/.exec(lines[0] ?? "");
    let oldPath = head?.[1];
    let newPath = head?.[2];
    let status: FileStatus = "modified";
    let binary = false;
    let i = 1;
    for (; i < lines.length && !lines[i]!.startsWith("@@"); i++) {
      const l = lines[i]!;
      if (l.startsWith("new file mode")) status = "added";
      else if (l.startsWith("deleted file mode")) status = "removed";
      else if (l.startsWith("rename from ")) {
        status = "renamed";
        oldPath = l.slice("rename from ".length);
      } else if (l.startsWith("rename to ")) newPath = l.slice("rename to ".length);
      else if (l.startsWith("--- ") && l !== "--- /dev/null") oldPath = l.slice(4).replace(/^a\//, "");
      else if (l.startsWith("+++ ") && l !== "+++ /dev/null") newPath = l.slice(4).replace(/^b\//, "");
      else if (l.startsWith("Binary files")) binary = true;
    }
    const path = status === "removed" ? (oldPath ?? newPath!) : (newPath ?? oldPath!);
    const hunks = parseHunks(lines.slice(i).join("\n"));
    files.push(
      makeFile({
        path,
        oldPath: status === "renamed" ? oldPath : undefined,
        status,
        hunks,
        binary,
      }),
    );
  }
  return files;
}

export function makeFile(input: { path: string; oldPath?: string; status: FileStatus; hunks: Hunk[]; binary?: boolean; tooLarge?: boolean }): DiffFile {
  const additions = input.hunks.reduce((n, h) => n + h.lines.filter((l) => l.type === "add").length, 0);
  const deletions = input.hunks.reduce((n, h) => n + h.lines.filter((l) => l.type === "del").length, 0);
  const file: DiffFile = {
    path: input.path,
    oldPath: input.oldPath,
    status: input.status,
    additions,
    deletions,
    hunks: input.hunks,
    language: languageOf(input.path),
  };
  const skip = input.binary ? "binary file" : input.tooLarge ? "diff too large to display" : skipReason(input.path);
  if (skip) file.skipped = skip;
  return file;
}

const LOCKFILES = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "Cargo.lock", "poetry.lock", "Gemfile.lock", "composer.lock", "go.sum", "uv.lock"];

/** Files a reviewer doesn't need narrated: lockfiles, build output, generated code, snapshots. */
export function skipReason(path: string): string | undefined {
  const name = path.split("/").pop() ?? path;
  if (LOCKFILES.includes(name)) return "lockfile";
  if (/(^|\/)(dist|build|out|vendor|node_modules|\.next)\//.test(path)) return "build output or vendored code";
  if (/\.min\.(js|css)$/.test(name) || /\.map$/.test(name)) return "minified or source map";
  if (/__snapshots__\/|\.snap$/.test(path)) return "test snapshot";
  if (/\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|zip|mp4|mp3)$/i.test(name)) return "binary file";
  if (/(^|\/)(generated|__generated__)\//.test(path) || /\.(pb|gen)\.\w+$/.test(name)) return "generated code";
  return undefined;
}

const EXT_LANG: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
  py: "python", java: "java", kt: "kotlin", go: "go", rs: "rust", rb: "ruby", php: "php", cs: "csharp",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", swift: "swift", scala: "scala", sql: "sql",
  json: "json", yml: "yaml", yaml: "yaml", toml: "toml", md: "markdown", html: "html", css: "css", scss: "scss",
  sh: "bash", bash: "bash", xml: "xml", dockerfile: "dockerfile", tf: "hcl", graphql: "graphql", vue: "vue", svelte: "svelte",
};

export function languageOf(path: string): string {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  if (name === "dockerfile") return "dockerfile";
  if (name === "makefile") return "makefile";
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  return EXT_LANG[ext] ?? "text";
}

export function isTestFile(path: string): boolean {
  return /(^|\/)(tests?|__tests__|spec)\//.test(path) || /\.(test|spec)\.\w+$/.test(path) || /_test\.(go|py)$/.test(path) || /(^|\/)test_\w+\.py$/.test(path);
}

/** Changed line numbers of a file on one side. */
export function changedLines(file: DiffFile, side: "new" | "old"): Set<number> {
  const out = new Set<number>();
  for (const h of file.hunks)
    for (const l of h.lines) {
      if (side === "new" && l.type === "add") out.add(l.newLine!);
      if (side === "old" && l.type === "del") out.add(l.oldLine!);
    }
  return out;
}

/** Every line number visible in the diff on one side (changed and context). */
export function visibleLines(file: DiffFile, side: "new" | "old"): Set<number> {
  const out = new Set<number>();
  for (const h of file.hunks)
    for (const l of h.lines) {
      const n = side === "new" ? l.newLine : l.oldLine;
      if (n !== undefined) out.add(n);
    }
  return out;
}
