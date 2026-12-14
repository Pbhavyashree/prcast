import { describe, expect, it } from "vitest";
import { changedLines, isTestFile, parseHunks, parseUnifiedDiff, skipReason } from "@/core/diff";
import { renderFile } from "@/core/render";
import { samplePullRequest } from "../fixtures";

describe("parseHunks", () => {
  it("numbers lines on both sides", () => {
    const hunks = parseHunks("@@ -10,3 +10,4 @@ fn\n a\n-b\n+B\n+C\n c");
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.lines).toEqual([
      { type: "ctx", content: "a", oldLine: 10, newLine: 10 },
      { type: "del", content: "b", oldLine: 11 },
      { type: "add", content: "B", newLine: 11 },
      { type: "add", content: "C", newLine: 12 },
      { type: "ctx", content: "c", oldLine: 12, newLine: 13 },
    ]);
  });

  it("handles single-line hunks and 'no newline' markers", () => {
    const [h] = parseHunks("@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+y");
    expect(h!.oldLines).toBe(1);
    expect(h!.lines.map((l) => l.type)).toEqual(["del", "add"]);
  });
});

describe("parseUnifiedDiff on a real git diff", () => {
  const pr = samplePullRequest();
  const byPath = Object.fromEntries(pr.files.map((f) => [f.path, f]));

  it("finds every file with its status", () => {
    expect(pr.files.map((f) => [f.path, f.status])).toEqual([
      ["migrations/0007_hash_api_keys.sql", "added"],
      ["package-lock.json", "modified"],
      ["src/db/users.ts", "modified"],
      ["src/rateLimit.ts", "added"],
      ["src/routes/auth.ts", "modified"],
      ["tests/auth.test.ts", "modified"],
    ]);
  });

  it("counts additions and deletions like git does", () => {
    expect([byPath["src/routes/auth.ts"]!.additions, byPath["src/routes/auth.ts"]!.deletions]).toEqual([10, 2]);
    expect(byPath["src/rateLimit.ts"]!.additions).toBe(22);
  });

  it("skips lockfiles", () => {
    expect(byPath["package-lock.json"]!.skipped).toBe("lockfile");
  });

  it("knows which lines changed", () => {
    const changed = changedLines(byPath["src/routes/auth.ts"]!, "new");
    expect(changed.has(4)).toBe(true); // import createRateLimiter
    expect(changed.has(1)).toBe(false);
  });

  it("parses renames and deletions", () => {
    const files = parseUnifiedDiff(
      "diff --git a/old.ts b/new.ts\nsimilarity index 90%\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1 +1 @@\n-a\n+b\n" +
        "diff --git a/gone.ts b/gone.ts\ndeleted file mode 100644\n--- a/gone.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-x\n-y\n",
    );
    expect(files.map((f) => [f.path, f.status, f.oldPath])).toEqual([
      ["new.ts", "renamed", "old.ts"],
      ["gone.ts", "removed", undefined],
    ]);
  });
});

describe("helpers", () => {
  it("recognises test files", () => {
    expect(["tests/a.ts", "src/a.test.ts", "pkg/a_test.go", "test_a.py"].every(isTestFile)).toBe(true);
    expect(isTestFile("src/testing-utils.ts")).toBe(false);
  });

  it("skips generated files", () => {
    expect(skipReason("dist/app.js")).toBeDefined();
    expect(skipReason("src/__snapshots__/a.snap")).toBeDefined();
    expect(skipReason("src/app.ts")).toBeUndefined();
  });

  it("renders numbered lines for the narrator", () => {
    const file = samplePullRequest().files.find((f) => f.path === "src/routes/auth.ts")!;
    const { text } = renderFile(file, 400);
    expect(text).toContain("+    4 │ import { createRateLimiter }");
    expect(text).toContain("-   13 │   req.session.userId = user.id;");
  });
});
