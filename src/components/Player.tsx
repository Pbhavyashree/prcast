"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Segment } from "@/core/types";
import type { PlayerData, PlayerFile, Row } from "@/server/view";
import { hasSpeech, rankVoices, speak, speakingSeconds, splitSentences, wordCount } from "./speech";

const RATES = [0.9, 1, 1.15, 1.3, 1.5];
const KIND_LABEL: Record<Segment["kind"], string> = { overview: "Overview", change: "Change", risk: "Look closely", test: "Tests", wrapup: "Before you approve" };

function store(key: string, value?: string): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    /* storage can be unavailable; it's only a convenience */
  }
  return null;
}

function fmt(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function Player({ data }: { data: PlayerData }) {
  const segments = data.walkthrough.segments;
  const sentences = useMemo(() => segments.map((s) => splitSentences(s.narration)), [segments]);
  const files = useMemo(() => new Map(data.files.map((f) => [f.path, f])), [data.files]);

  const [index, setIndex] = useState(0);
  const [sentence, setSentence] = useState(0);
  const [charAt, setCharAt] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceUri, setVoiceUri] = useState<string>("");
  const [silent, setSilent] = useState(false);

  // Restore preferences and the chapter in the URL.
  useEffect(() => {
    const r = Number(store("prcast.rate"));
    if (RATES.includes(r)) setRate(r);
    const m = /^#chapter-(\d+)$/.exec(window.location.hash);
    if (m) setIndex(Math.min(segments.length - 1, Math.max(0, Number(m[1]) - 1)));
    if (!hasSpeech()) {
      setSilent(true);
      return;
    }
    const load = () => {
      const ranked = rankVoices(window.speechSynthesis.getVoices());
      setVoices(ranked);
      const saved = store("prcast.voice");
      setVoiceUri((current) => current || (ranked.find((v) => v.voiceURI === saved) ?? ranked[0])?.voiceURI || "");
    };
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", load);
      window.speechSynthesis.cancel();
    };
  }, [segments.length]);

  useEffect(() => {
    history.replaceState(null, "", `#chapter-${index + 1}`);
  }, [index]);

  const goTo = useCallback(
    (i: number) => {
      setIndex(Math.max(0, Math.min(segments.length - 1, i)));
      setSentence(0);
      setCharAt(-1);
    },
    [segments.length],
  );

  // The narration loop: speak the current sentence, then advance.
  useEffect(() => {
    if (!playing) return;
    const text = sentences[index]?.[sentence];
    if (!text) return;
    let active = true;
    let pause: ReturnType<typeof setTimeout> | undefined;
    const voice = voices.find((v) => v.voiceURI === voiceUri) ?? null;
    const handle = speak(
      text,
      {
        rate,
        voice,
        onWord: (c) => active && setCharAt(c),
        onUnavailable: () => active && setSilent(true),
        onEnd: () => {
          if (!active) return;
          if (sentence + 1 < sentences[index]!.length) {
            setSentence(sentence + 1);
            setCharAt(-1);
          } else if (index + 1 < segments.length) {
            pause = setTimeout(() => active && goTo(index + 1), 450);
          } else {
            setPlaying(false);
            setCharAt(-1);
          }
        },
      },
      silent,
    );
    return () => {
      active = false;
      clearTimeout(pause);
      handle.cancel();
    };
  }, [playing, index, sentence, rate, voiceUri, voices, silent, sentences, segments.length, goTo]);

  // Keyboard: space to play/pause, arrows for chapters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, button")) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") goTo(index + 1);
      else if (e.key === "ArrowLeft") goTo(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, goTo]);

  const seg = segments[index]!;
  const lengths = segments.map((s) => speakingSeconds(s.narration, rate));
  const total = lengths.reduce((a, b) => a + b, 0);
  const sentenceShare = (i: number, upTo: number, within: number) => {
    const all = sentences[i]!;
    const words = all.map(wordCount);
    const sum = words.reduce((a, b) => a + b, 0) || 1;
    return (words.slice(0, upTo).reduce((a, b) => a + b, 0) + within * (words[upTo] ?? 0)) / sum;
  };
  const current = sentences[index]![sentence] ?? "";
  const within = charAt >= 0 && current ? Math.min(1, charAt / current.length) : 0;
  const chapterProgress = sentenceShare(index, sentence, within);
  const elapsed = lengths.slice(0, index).reduce((a, b) => a + b, 0) + lengths[index]! * chapterProgress;
  const risks = segments.filter((s) => s.kind === "risk");

  return (
    <>
      <header className="episode">
        <a className="repo" href={data.url}>
          {data.owner}/{data.repo} #{data.number}
        </a>
        <h1>{data.title}</h1>
        <div className="facts">
          <span>by {data.author}</span>
          <span>
            <span className="plus">+{data.additions}</span> <span className="minus">−{data.deletions}</span>
          </span>
          <span>{segments.length} chapters · {fmt(total)}</span>
          <span className={`risk-chip risk-${data.walkthrough.riskLevel}`}>{data.walkthrough.riskLevel} review risk</span>
        </div>
      </header>

      <div className="studio">
        <ol className="chapters" aria-label="Chapters">
          {segments.map((s, i) => (
            <li key={s.id}>
              <button className={`chapter k-${s.kind}`} aria-current={i === index} onClick={() => goTo(i)}>
                <span className="bar" aria-hidden="true" />
                <span style={{ minWidth: 0 }}>
                  <span className="ct">{s.title}</span>
                  <span className="cf">
                    {s.file ? `${s.file}:${s.startLine}${s.endLine !== s.startLine ? `–${s.endLine}` : ""}` : s.kind === "overview" ? "What changes and why" : "What to check"}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <section className="stage" aria-label="Code">
          <div className="stage-head">
            <span className="stage-path">
              {seg.file ? (
                <>
                  {seg.file}
                  <span style={{ color: "var(--stage-muted)" }}>{seg.side === "old" ? " (removed lines)" : ""}</span>
                </>
              ) : (
                <span style={{ color: "var(--stage-muted)" }}>{KIND_LABEL[seg.kind]}</span>
              )}
            </span>
            {seg.file && files.get(seg.file) && <a href={files.get(seg.file)!.githubAnchor}>Open on GitHub ↗</a>}
          </div>

          {seg.file && files.get(seg.file)?.rows ? (
            <CodeView key={seg.file} file={files.get(seg.file)!} seg={seg} />
          ) : seg.kind === "overview" ? (
            <div className="slate">
              <p className="big">{data.walkthrough.summary}</p>
              <FileMap files={data.files} />
            </div>
          ) : (
            <div className="slate">
              <p className="big">{seg.narration}</p>
              {risks.length > 0 && (
                <ul className="flags">
                  {risks.map((r) => (
                    <li key={r.id}>
                      <button className="flag" onClick={() => goTo(segments.indexOf(r))} style={{ background: "none", border: 0, padding: 0, font: "inherit", cursor: "pointer", textAlign: "left" }}>
                        <span className="dot" aria-hidden="true" />
                        <span>
                          {r.title} <span className="mono" style={{ color: "var(--stage-muted)" }}>{r.file}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="captions" aria-live="off">
            <div className="label">
              {playing ? (
                <span className="onair">
                  <i aria-hidden="true" />
                  {silent ? "Reading" : "Speaking"}
                </span>
              ) : (
                <span>Chapter {index + 1} of {segments.length}</span>
              )}
              <span>· {KIND_LABEL[seg.kind]}</span>
            </div>
            <Captions sentences={sentences[index]!} sentence={sentence} charAt={playing || sentence > 0 ? charAt : -1} />
          </div>
        </section>
      </div>

      <div className="transport">
        <div className="timeline" role="group" aria-label="Timeline">
          {segments.map((s, i) => (
            <button
              key={s.id}
              className={`tl k-${s.kind}`}
              style={{ flexGrow: Math.max(1, lengths[i]!) }}
              aria-current={i === index}
              aria-label={`Chapter ${i + 1}: ${s.title}`}
              title={s.title}
              onClick={() => goTo(i)}
            >
              <span className="fill" style={{ width: `${i < index ? 100 : i === index ? chapterProgress * 100 : 0}%` }} />
            </button>
          ))}
        </div>
        <div className="controls">
          <button className="icon-btn" onClick={() => goTo(index - 1)} aria-label="Previous chapter" disabled={index === 0}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg>
          </button>
          <button className="icon-btn play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"}>
            {playing ? (
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
            )}
          </button>
          <button className="icon-btn" onClick={() => goTo(index + 1)} aria-label="Next chapter" disabled={index === segments.length - 1}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg>
          </button>
          <span className="time">
            {fmt(elapsed)} / {fmt(total)}
          </span>
          <span className="spacer" />
          <label>
            Speed
            <select
              value={rate}
              onChange={(e) => {
                setRate(Number(e.target.value));
                store("prcast.rate", e.target.value);
              }}
            >
              {RATES.map((r) => (
                <option key={r} value={r}>{r}×</option>
              ))}
            </select>
          </label>
          {voices.length > 1 && (
            <label>
              Voice
              <select
                value={voiceUri}
                onChange={(e) => {
                  setVoiceUri(e.target.value);
                  store("prcast.voice", e.target.value);
                }}
              >
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>{v.name.replace(/^Microsoft |^Google /, "").replace(/ Online \(Natural\)/, "")}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <details className="report">
        <summary>How this walkthrough was checked</summary>
        <p>
          Written by {data.walkthrough.narrator.startsWith("anthropic") ? `an AI model (${data.walkthrough.narrator.replace("anthropic:", "")})` : data.walkthrough.narrator.startsWith("heuristic") ? "the offline rules narrator" : data.walkthrough.narrator}.
          Every chapter was checked against the diff: {Math.round(data.walkthrough.report.fileCoverage * 100)}% of changed files and{" "}
          {Math.round(data.walkthrough.report.lineCoverage * 100)}% of changed lines are covered by a chapter.
        </p>
        {data.walkthrough.report.dropped.length > 0 && (
          <>
            <p>Left out because they didn&apos;t match the code:</p>
            <ul>
              {data.walkthrough.report.dropped.map((d, i) => (
                <li key={i}>
                  {d.title}: {d.reason}
                </li>
              ))}
            </ul>
          </>
        )}
        {data.files.some((f) => f.skipped) && (
          <p>Not narrated: {data.files.filter((f) => f.skipped).map((f) => `${f.path} (${f.skipped})`).join(", ")}.</p>
        )}
      </details>
    </>
  );
}

function Captions({ sentences, sentence, charAt }: { sentences: string[]; sentence: number; charAt: number }) {
  const text = sentences[sentence] ?? "";
  if (charAt < 0) return <p className="said">{sentences.join(" ")}</p>;
  const end = text.slice(charAt).search(/\s|$/);
  const wordEnd = charAt + (end < 0 ? text.length - charAt : end);
  return (
    <p>
      <span className="said">{text.slice(0, charAt)}</span>
      <span className="now">{text.slice(charAt, wordEnd)}</span>
      <span>{text.slice(wordEnd)}</span>
    </p>
  );
}

function rowsOn(rows: Row[], seg: Segment): boolean[] {
  const on = rows.map((r) => {
    if (seg.side === "old") return r.o !== undefined && r.t !== "add" && r.o >= seg.startLine! && r.o <= seg.endLine!;
    return r.n !== undefined && r.n >= seg.startLine! && r.n <= seg.endLine!;
  });
  // On the new side, deleted lines sitting inside the highlighted block belong to it too.
  if (seg.side !== "old") {
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]!.t !== "del" || on[i]) continue;
      let before = i - 1;
      while (before >= 0 && rows[before]!.t === "del") before--;
      let after = i + 1;
      while (after < rows.length && rows[after]!.t === "del") after++;
      if (on[before] && on[after]) on[i] = true;
    }
  }
  return on;
}

function CodeView({ file, seg }: { file: PlayerFile; seg: Segment }) {
  const box = useRef<HTMLDivElement>(null);
  const rows = file.rows!;
  const on = useMemo(() => rowsOn(rows, seg), [rows, seg]);

  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(".r.on");
    if (el && box.current) box.current.scrollTo({ top: Math.max(0, el.offsetTop - box.current.clientHeight * 0.22) });
  }, [seg.id]);

  return (
    <div className="code focusing" ref={box} tabIndex={0} aria-label={`Diff of ${file.path}`}>
      {rows.map((r, i) => (
        <div key={i} className={`r ${r.t}${on[i] ? " on" : ""}`}>
          <span className="ln">{r.t === "gap" ? "" : (r.o ?? "")}</span>
          <span className="ln">{r.t === "gap" ? "" : (r.n ?? "")}</span>
          <span className="mk">{r.t === "add" ? "+" : r.t === "del" ? "−" : r.t === "gap" ? "⋯" : " "}</span>
          <span>
            {r.tok.map(([text, , dark], k) => (
              <span key={k} style={dark ? { color: dark } : undefined}>
                {text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

function FileMap({ files }: { files: PlayerFile[] }) {
  const max = Math.max(1, ...files.map((f) => f.additions + f.deletions));
  return (
    <div className="filemap" aria-label="Files changed">
      {files.map((f) => {
        const total = f.additions + f.deletions;
        return (
          <div className="fm" key={f.path}>
            <span className={`p${f.skipped ? " skip" : ""}`}>
              {f.path}
              {f.skipped ? ` · ${f.skipped}` : ""}
            </span>
            <span className="bars" aria-label={`${f.additions} added, ${f.deletions} removed`}>
              <span className="a" style={{ width: `${(f.additions / max) * 100}%` }} />
              <span className="d" style={{ width: `${(f.deletions / max) * 100}%` }} />
              <span style={{ width: `${100 - (total / max) * 100}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
