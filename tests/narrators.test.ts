import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { ground } from "@/core/ground";
import { AnthropicNarrator, toolInputSchema } from "@/core/narrators/anthropic";
import { HeuristicNarrator } from "@/core/narrators/heuristic";
import { buildWalkthrough } from "@/core/pipeline";
import type { Narrator } from "@/core/types";
import { samplePullRequest } from "../fixtures";

const pr = samplePullRequest();

describe("HeuristicNarrator", () => {
  it("produces a fully grounded walkthrough of the sample", async () => {
    const w = ground(pr, await new HeuristicNarrator().narrate(pr), "heuristic");
    expect(w.report.dropped).toEqual([]);
    expect(w.segments[0]!.kind).toBe("overview");
    expect(w.segments.at(-1)!.kind).toBe("wrapup");
    expect(w.report.fileCoverage).toBe(1);
    expect(w.riskLevel).toBe("high");
  });

  it("flags the migration and the auth change as risks, but not the tests", async () => {
    const w = ground(pr, await new HeuristicNarrator().narrate(pr), "heuristic");
    const risky = w.segments.filter((s) => s.kind === "risk").map((s) => s.file);
    expect(risky).toContain("migrations/0007_hash_api_keys.sql");
    expect(risky).toContain("src/routes/auth.ts");
    expect(w.segments.find((s) => s.file === "tests/auth.test.ts")!.kind).toBe("test");
  });
});

function fakeClient(input: unknown) {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client = {
    messages: {
      create: async (params: Anthropic.MessageCreateParamsNonStreaming) => {
        calls.push(params);
        return { content: [{ type: "tool_use", id: "t", name: "record_walkthrough", input }] };
      },
    },
  } as unknown as Pick<Anthropic, "messages">;
  return { client, calls };
}

describe("AnthropicNarrator", () => {
  const valid = {
    summary: "Adds login rate limiting.",
    riskLevel: "high",
    segments: [
      { kind: "overview", title: "Overview", narration: "Two things change." },
      { kind: "risk", title: "Migration", narration: "This drops the plain key column.", file: "migrations/0007_hash_api_keys.sql", side: "new", startLine: 3, endLine: 3 },
    ],
  };

  it("sends the numbered diff and forces the structured tool", async () => {
    const { client, calls } = fakeClient(valid);
    const raw = await new AnthropicNarrator("m", client).narrate(pr);
    expect(raw.segments).toHaveLength(2);
    expect(calls[0]!.tool_choice).toEqual({ type: "tool", name: "record_walkthrough" });
    expect(JSON.stringify(calls[0]!.messages)).toContain("│ ALTER TABLE api_keys DROP COLUMN key;");
  });

  it("rejects output that doesn't match the schema", async () => {
    const { client } = fakeClient({ summary: "x", riskLevel: "extreme", segments: [] });
    await expect(new AnthropicNarrator("m", client).narrate(pr)).rejects.toThrow();
  });

  it("has a plain object JSON Schema", () => {
    expect((toolInputSchema() as Record<string, unknown>).type).toBe("object");
  });
});

describe("buildWalkthrough", () => {
  it("falls back to the offline narrator when the AI fails", async () => {
    const broken: Narrator = { name: "anthropic:test", narrate: async () => Promise.reject(new Error("overloaded")) };
    const w = await buildWalkthrough(pr, broken);
    expect(w.narrator).toMatch(/^heuristic \(fallback: overloaded\)/);
    expect(w.segments.length).toBeGreaterThan(2);
  });

  it("falls back when every AI chapter points at the wrong lines", async () => {
    const lost: Narrator = {
      name: "anthropic:test",
      narrate: async () => ({ summary: "s", riskLevel: "low", segments: [{ kind: "change", title: "x", narration: "y", file: "nope.ts", startLine: 1, endLine: 2 }] }),
    };
    expect((await buildWalkthrough(pr, lost)).narrator).toMatch(/fallback/);
  });
});
