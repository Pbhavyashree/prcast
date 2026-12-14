/**
 * Narrate a pull request in the terminal, without the web app:
 *   npm run cli -- sample
 *   npm run cli -- https://github.com/owner/repo/pull/123
 * Uses ANTHROPIC_API_KEY if set (otherwise the offline narrator) and GITHUB_TOKEN if set.
 */
import { buildWalkthrough } from "../src/core/pipeline";
import { GitHubClient, parsePullRequestUrl } from "../src/server/github";
import { estimateSeconds, formatDuration } from "../src/server/walkthroughs";
import { samplePullRequest } from "../fixtures";

const arg = process.argv[2] ?? "sample";
let pr;
if (arg === "sample") pr = samplePullRequest();
else {
  const ref = parsePullRequestUrl(arg);
  if (!ref) {
    console.error("Give a GitHub pull request link, or 'sample'.");
    process.exit(1);
  }
  pr = await new GitHubClient(process.env.GITHUB_TOKEN ?? null).getPullRequest(ref.owner, ref.repo, ref.number);
}

const started = Date.now();
const w = await buildWalkthrough(pr);
console.log(`\n${pr.owner}/${pr.repo}#${pr.number}: ${pr.title}`);
console.log(`${w.segments.length} chapters, ${formatDuration(estimateSeconds(w))}, risk ${w.riskLevel}, narrated by ${w.narrator} in ${Date.now() - started} ms\n`);
for (const [i, s] of w.segments.entries()) {
  const where = s.file ? `  ${s.file}:${s.startLine}-${s.endLine}${s.side === "old" ? " (old)" : ""}` : "";
  console.log(`${String(i + 1).padStart(2)}. [${s.kind}] ${s.title}${where}\n    ${s.narration}\n`);
}
const r = w.report;
console.log(`Coverage: ${Math.round(r.fileCoverage * 100)}% of files, ${Math.round(r.lineCoverage * 100)}% of changed lines.`);
if (r.dropped.length) console.log(`Dropped:\n${r.dropped.map((d) => `  - ${d.title}: ${d.reason}`).join("\n")}`);
if (r.adjusted.length) console.log(`Adjusted:\n${r.adjusted.map((d) => `  - ${d.title}: ${d.reason}`).join("\n")}`);
