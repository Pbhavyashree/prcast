import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { renderPullRequest } from "../render";
import type { Narrator, PullRequest, RawWalkthrough } from "../types";

const SegmentSchema = z.object({
  kind: z.enum(["overview", "change", "risk", "test", "wrapup"]),
  title: z.string().min(1).max(80).describe("Short chapter title, e.g. 'New retry logic in the payment client'"),
  narration: z
    .string()
    .min(1)
    .describe("What you SAY for this chapter: 1-3 spoken sentences, at most 60 words. Plain speech, no markdown, no code read out symbol by symbol."),
  file: z.string().optional().describe("Path of the file this chapter is about, exactly as in the diff. Omit for overview and wrap-up."),
  side: z.enum(["new", "old"]).optional().describe("'old' only when talking about deleted lines (marked '-'). Otherwise 'new'."),
  startLine: z.number().int().positive().optional().describe("First line number of the code being discussed, from the number column."),
  endLine: z.number().int().positive().optional().describe("Last line number of the code being discussed."),
});

export const WalkthroughSchema = z.object({
  summary: z.string().describe("Two sentences: what this pull request does and why it matters."),
  riskLevel: z.enum(["low", "medium", "high"]).describe("How carefully a reviewer needs to look."),
  segments: z.array(SegmentSchema).min(2).max(24),
});

const SYSTEM_PROMPT = `You are a senior engineer recording a short audio walkthrough of a pull request for the colleague who will review it. They will listen while the code you mention is highlighted on screen.

Write the walkthrough as chapters:
1. One "overview" chapter: what the change does and how it is organised. About 20 seconds when spoken.
2. Then "change", "risk" and "test" chapters in the order a reviewer should read the code: data model and types first, then core logic, then interfaces/API/UI, then tests. Group small related edits into one chapter. Skip trivial edits (imports, formatting).
3. One "wrapup" chapter: what to check before approving.

Rules:
- Every chapter except overview and wrap-up MUST name a file and a line range using the numbers in the diff's number column. Point at the lines you are actually talking about, and keep ranges tight (usually under 30 lines). A program checks every range against the diff and drops chapters that point at lines that are not there or were not changed.
- Lines marked "-" were deleted: to discuss them use side "old" and their number. Everything else uses side "new".
- Speak naturally, like explaining to a colleague: "Here the retry loop now backs off exponentially". Never read code character by character, never use markdown or bullet points.
- Use "risk" for chapters a reviewer must not skim: security, data loss, concurrency, money, breaking API changes, missing error handling, missing tests. Say concretely what could go wrong.
- Only describe what the diff shows. If intent is unclear, say so instead of guessing.
- Aim for 4 to 12 chapters in total, fewer for small changes. The whole walkthrough should take under 3 minutes to listen to.`;

const TOOL = "record_walkthrough";

type MessagesClient = Pick<Anthropic, "messages">;

export function toolInputSchema(): Anthropic.Tool.InputSchema {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(WalkthroughSchema) as Record<string, unknown>;
  return schema as Anthropic.Tool.InputSchema;
}

export class AnthropicNarrator implements Narrator {
  readonly name: string;
  private client: MessagesClient;

  constructor(
    private model = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
    client?: MessagesClient,
  ) {
    this.name = `anthropic:${model}`;
    this.client = client ?? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }

  async narrate(pr: PullRequest): Promise<RawWalkthrough> {
    const { text } = renderPullRequest(pr);
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools: [{ name: TOOL, description: "Record the walkthrough chapters.", input_schema: toolInputSchema() }],
      tool_choice: { type: "tool", name: TOOL },
      messages: [{ role: "user", content: `<pull_request>\n${text}\n</pull_request>` }],
    });
    const block = response.content.find((b) => b.type === "tool_use");
    if (!block || block.type !== "tool_use") throw new Error("The model did not return a walkthrough.");
    return WalkthroughSchema.parse(block.input);
  }
}
