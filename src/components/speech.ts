/**
 * Speaking one sentence at a time, with word positions for captions.
 *
 * Uses the browser's built-in speech (Web Speech API), so it costs nothing
 * and needs no audio files. Where speech isn't available (some browsers,
 * screenshots, CI), it falls back to a silent timer at speaking pace, so the
 * walkthrough still advances and the captions still run.
 */

export interface SpeakHandle {
  cancel(): void;
}

export interface SpeakOptions {
  rate: number;
  voice: SpeechSynthesisVoice | null;
  onWord: (charIndex: number) => void;
  onEnd: () => void;
  /** Called instead of onEnd when the browser has no working voice (it "finishes" instantly). */
  onUnavailable?: () => void;
}

export const WORDS_PER_MINUTE = 150;

export function hasSpeech(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Split at sentence ends only: "src/app.ts" or "v1.2" must not break a sentence. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?]["')\]]?)\s+(?=["'(]?[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Seconds a text takes to say at this rate. */
export function speakingSeconds(text: string, rate = 1): number {
  return (wordCount(text) / (WORDS_PER_MINUTE * rate)) * 60;
}

function speakSilently(text: string, opts: SpeakOptions): SpeakHandle {
  const words = [...text.matchAll(/\S+/g)].map((m) => m.index!);
  const perWord = (60 / (WORDS_PER_MINUTE * opts.rate)) * 1000;
  let i = 0;
  let cancelled = false;
  const tick = () => {
    if (cancelled) return;
    if (i < words.length) {
      opts.onWord(words[i]!);
      i++;
      timer = setTimeout(tick, perWord);
    } else opts.onEnd();
  };
  let timer = setTimeout(tick, 0);
  return {
    cancel() {
      cancelled = true;
      clearTimeout(timer);
    },
  };
}

export function speak(text: string, opts: SpeakOptions, silent = false): SpeakHandle {
  if (silent || !hasSpeech()) return speakSilently(text, opts);
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = opts.rate;
  if (opts.voice) {
    u.voice = opts.voice;
    u.lang = opts.voice.lang;
  } else u.lang = "en-US";
  let done = false;
  let sawBoundary = false;
  const started = Date.now();
  const expectedMs = speakingSeconds(text, opts.rate) * 1000;
  const finish = () => {
    if (done) return;
    done = true;
    // A sentence that "ends" almost immediately was never spoken: no usable voice.
    if (opts.onUnavailable && expectedMs > 1200 && Date.now() - started < expectedMs * 0.15) opts.onUnavailable();
    else opts.onEnd();
  };
  u.onboundary = (e) => {
    if (e.name === "word" || e.name === undefined) {
      sawBoundary = true;
      opts.onWord(e.charIndex);
    }
  };
  u.onend = finish;
  u.onerror = (e) => {
    // "interrupted"/"canceled" come from our own cancel(); anything else, keep going silently.
    if (e.error === "interrupted" || e.error === "canceled") return;
    finish();
  };
  // Some voices never fire boundary events: start captions at the first word anyway.
  opts.onWord(0);
  synth.cancel();
  synth.speak(u);
  // Chrome can stall without firing 'end'. Watchdog: if speech takes far longer than expected, move on.
  const watchdog = setTimeout(() => {
    if (!done && !synth.speaking) finish();
  }, speakingSeconds(text, opts.rate) * 1000 * 2.5 + 3000);
  void sawBoundary;
  return {
    cancel() {
      done = true;
      clearTimeout(watchdog);
      synth.cancel();
    },
  };
}

const PREFERRED = /natural|neural|online|google|samantha|daniel|karen|aria|jenny|guy|serena|moira/i;

/** English voices, best-sounding first. */
export function rankVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith("en"))
    .sort((a, b) => Number(PREFERRED.test(b.name)) - Number(PREFERRED.test(a.name)) || Number(b.localService) - Number(a.localService));
}
