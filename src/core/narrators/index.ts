import type { Narrator } from "../types";
import { AnthropicNarrator } from "./anthropic";
import { HeuristicNarrator } from "./heuristic";

/** The AI narrator when an API key is set, otherwise the offline one. */
export function defaultNarrator(): Narrator {
  return process.env.ANTHROPIC_API_KEY ? new AnthropicNarrator() : new HeuristicNarrator();
}

export { AnthropicNarrator, HeuristicNarrator };
