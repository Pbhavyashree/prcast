import { ground } from "./ground";
import { defaultNarrator } from "./narrators";
import type { Narrator, PullRequest, Walkthrough } from "./types";

/**
 * Narrate a pull request and ground the result. If the AI narrator fails or
 * returns nothing usable, fall back to the offline narrator, so a reviewer
 * always gets a walkthrough.
 */
export async function buildWalkthrough(pr: PullRequest, narrator: Narrator = defaultNarrator()): Promise<Walkthrough> {
  try {
    const result = ground(pr, await narrator.narrate(pr), narrator.name);
    if (result.segments.some((s) => s.file) || narrator.name === "heuristic") return result;
    throw new Error("no usable chapters");
  } catch (e) {
    if (narrator.name === "heuristic") throw e;
    const { HeuristicNarrator } = await import("./narrators/heuristic");
    const fallback = new HeuristicNarrator();
    const result = ground(pr, await fallback.narrate(pr), `${fallback.name} (fallback: ${e instanceof Error ? e.message : String(e)})`);
    return result;
  }
}
