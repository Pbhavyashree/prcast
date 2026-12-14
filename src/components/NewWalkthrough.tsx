"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function NewWalkthrough() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(body: { url: string } | { sample: true }) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/walkthroughs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !data.id) {
      setBusy(false);
      setError(data.error ?? "Something went wrong. Try again.");
      return;
    }
    router.push(`/w/${data.id}`);
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <form
        className="linkform"
        onSubmit={(e) => {
          e.preventDefault();
          void create({ url });
        }}
      >
        <label htmlFor="pr-url" className="sr-only">Pull request link</label>
        <input
          id="pr-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo/pull/123"
          autoComplete="off"
          spellCheck={false}
          inputMode="url"
        />
        <button className="btn" disabled={busy || url.trim().length < 5}>
          {busy ? "Starting…" : "Make a walkthrough"}
        </button>
      </form>
      <p className="formnote">
        Public repositories only.{" "}
        <button type="button" className="linklike" onClick={() => void create({ sample: true })} disabled={busy} style={{ font: "inherit", background: "none", border: 0, padding: 0, color: "var(--voice)", cursor: "pointer", fontWeight: 600 }}>
          Or play a sample pull request
        </button>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
