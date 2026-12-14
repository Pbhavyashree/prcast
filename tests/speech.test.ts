import { describe, expect, it } from "vitest";
import { speakingSeconds, splitSentences } from "@/components/speech";

describe("splitSentences", () => {
  it("splits at sentence ends but not inside file names or versions", () => {
    expect(splitSentences("Most of the work is in src/rateLimit.ts. Version 1.2 adds retries! Why? Because.")).toEqual([
      "Most of the work is in src/rateLimit.ts.",
      "Version 1.2 adds retries!",
      "Why?",
      "Because.",
    ]);
  });
});

describe("speakingSeconds", () => {
  it("assumes about 150 words a minute", () => {
    expect(speakingSeconds(Array(150).fill("word").join(" "))).toBe(60);
    expect(speakingSeconds(Array(150).fill("word").join(" "), 1.5)).toBe(40);
  });
});
