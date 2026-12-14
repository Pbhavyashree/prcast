import { isTestFile } from "../diff";
import { rankFiles } from "../render";
import type { DiffFile, DiffLine, Narrator, PullRequest, RawSegment, RawWalkthrough } from "../types";

/**
 * A deterministic narrator that needs no API key. It finds the changed blocks
 * of each file, names the functions and classes added or removed, and flags
 * risky patterns. It is the offline fallback and the baseline the AI narrator
 * is compared against.
 */

interface Block {
  side: "new" | "old";
  start: number;
  end: number;
  lines: DiffLine[];
}

const DECLARATION = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/,
  /^\s*(?:public|private|protected|internal)\s+(?:static\s+)?(?:async\s+)?[\w<>\[\],\s]+\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
];

const RISKS: [RegExp, string][] = [
  [/password|passwd|secret|api[_-]?key|token|credential/i, "touches credentials or secrets"],
  [/\b(auth|login|session|permission|role|jwt|oauth)\b/i, "changes authentication or permissions"],
  [/\b(DROP|ALTER|DELETE FROM|TRUNCATE)\b|migration/i, "changes the database schema or deletes data"],
  [/\beval\(|dangerouslySetInnerHTML|innerHTML\s*=|exec\(|child_process|subprocess/, "runs dynamic code or raw HTML"],
  [/\b(payment|invoice|price|amount|currency|refund)\b/i, "touches money calculations"],
  [/console\.log\(|print\(|debugger;/, "leaves debug output in"],
  [/\bTODO\b|\bFIXME\b|\bHACK\b/, "adds a TODO or known hack"],
  [/catch\s*\([^)]*\)\s*\{\s*\}|except:\s*pass/, "swallows an error silently"],
];

function blocksOf(file: DiffFile): Block[] {
  const blocks: Block[] = [];
  for (const h of file.hunks) {
    let current: Block | null = null;
    let gap = 0;
    for (const l of h.lines) {
      if (l.type === "ctx") {
        gap++;
        if (current) current.lines.push(l);
        if (gap > 2) current = null;
        continue;
      }
      gap = 0;
      const side = l.type === "add" ? "new" : "old";
      const n = (side === "new" ? l.newLine : l.oldLine)!;
      // Prefer the new side: a block that has additions is described on the new side.
      if (current && (current.side === side || side === "old")) {
        current.lines.push(l);
        if (current.side === side) current.end = Math.max(current.end, n);
      } else if (current && current.side === "old" && side === "new") {
        current.side = "new";
        current.start = n;
        current.end = n;
        current.lines.push(l);
      } else {
        current = { side, start: n, end: n, lines: [l] };
        blocks.push(current);
      }
    }
  }
  for (const b of blocks) b.lines = b.lines.filter((l, i, arr) => l.type !== "ctx" || i < arr.length - 1);
  return blocks.sort((a, b) => b.lines.length - a.lines.length);
}

function names(lines: DiffLine[], type: "add" | "del"): string[] {
  const found = new Set<string>();
  for (const l of lines) {
    if (l.type !== type) continue;
    for (const re of DECLARATION) {
      const m = re.exec(l.content);
      if (m?.[1] && !["if", "for", "while", "switch", "return"].includes(m[1])) {
        found.add(m[1]);
        break;
      }
    }
  }
  return [...found];
}

function risksIn(lines: DiffLine[]): string[] {
  const found = new Set<string>();
  for (const l of lines) {
    if (l.type === "ctx") continue;
    for (const [re, why] of RISKS) if (re.test(l.content)) found.add(why);
  }
  return [...found];
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const shortPath = (p: string) => p.split("/").slice(-2).join("/");

function describeBlock(file: DiffFile, b: Block): RawSegment {
  const added = names(b.lines, "add");
  const removed = names(b.lines, "del");
  const adds = b.lines.filter((l) => l.type === "add").length;
  const dels = b.lines.filter((l) => l.type === "del").length;
  const test = isTestFile(file.path);
  // Test code mentions passwords and tokens all the time: don't flag it.
  const risks = test ? [] : risksIn(b.lines);
  const parts: string[] = [];

  if (test) {
    const cases = b.lines.filter((l) => l.type === "add" && /\b(it|test|describe)\s*\(|def test_|@Test/.test(l.content)).length;
    parts.push(cases ? `In the tests, ${cases} test case${cases === 1 ? "" : "s"} ${cases === 1 ? "is" : "are"} added here.` : `The tests in ${shortPath(file.path)} change here.`);
  } else if (file.status === "added") {
    parts.push(added.length ? `This new file introduces ${list(added.map((n) => `${n}`))}.` : `This is a new file, ${shortPath(file.path)}.`);
  } else if (file.status === "removed") {
    parts.push(`${shortPath(file.path)} is deleted${removed.length ? `, removing ${list(removed)}` : ""}.`);
  } else {
    const what = added.length && removed.length ? `${list(removed)} is replaced by ${list(added)}` : added.length ? `${list(added)} is added` : removed.length ? `${list(removed)} is removed` : null;
    parts.push(what ? `In ${shortPath(file.path)}, ${what}.` : `In ${shortPath(file.path)}, ${adds} line${adds === 1 ? "" : "s"} ${adds === 1 ? "is" : "are"} added${dels ? ` and ${dels} removed` : ""}.`);
  }
  if (risks.length) parts.push(`Worth a careful look: this ${list(risks)}.`);

  const kind = test ? "test" : risks.length ? "risk" : "change";
  const title = test ? `Tests: ${shortPath(file.path)}` : added[0] ? `${added[0]} in ${shortPath(file.path)}` : shortPath(file.path);
  return { kind, title, narration: parts.join(" "), file: file.path, side: b.side, startLine: b.start, endLine: b.end };
}

export class HeuristicNarrator implements Narrator {
  readonly name = "heuristic";

  async narrate(pr: PullRequest): Promise<RawWalkthrough> {
    const files = rankFiles(pr.files.filter((f) => !f.skipped && f.additions + f.deletions > 0));
    const segments: RawSegment[] = [];
    const allRisks = new Set<string>();

    for (const f of files.slice(0, 10)) {
      for (const b of blocksOf(f).slice(0, 2)) {
        const seg = describeBlock(f, b);
        if (!isTestFile(f.path)) risksIn(b.lines).forEach((r) => allRisks.add(r));
        segments.push(seg);
      }
    }

    const adds = pr.files.reduce((n, f) => n + f.additions, 0);
    const dels = pr.files.reduce((n, f) => n + f.deletions, 0);
    const sourceFiles = files.filter((f) => !isTestFile(f.path));
    const testFiles = files.filter((f) => isTestFile(f.path));
    const top = files[0];
    const overview = [
      `This pull request, "${pr.title}", changes ${files.length} file${files.length === 1 ? "" : "s"}, adding ${adds} lines and removing ${dels}.`,
      top ? `Most of the work is in ${shortPath(top.path)}.` : "",
      files.length > 10 ? `This walkthrough covers the ten largest files.` : "",
    ].filter(Boolean).join(" ");

    const wrap: string[] = [];
    if (sourceFiles.length && !testFiles.length) wrap.push("No tests were changed, so check how this is covered.");
    if (testFiles.length) wrap.push(`Tests were updated in ${testFiles.length} file${testFiles.length === 1 ? "" : "s"}.`);
    if (allRisks.size) wrap.push(`Before approving, look again at the parts flagged as risky.`);
    if (!wrap.length) wrap.push("That's the whole change.");

    const riskLevel = allRisks.size >= 3 || (allRisks.size && !testFiles.length) ? "high" : allRisks.size ? "medium" : "low";
    return {
      summary: overview,
      riskLevel,
      segments: [{ kind: "overview", title: "Overview", narration: overview }, ...segments, { kind: "wrapup", title: "Wrap-up", narration: wrap.join(" ") }],
    };
  }
}
