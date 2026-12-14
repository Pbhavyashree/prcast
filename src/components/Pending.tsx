"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function Pending({ id, title, repo, failed }: { id: string; title: string; repo: string; failed: string | null }) {
  const router = useRouter();
  useEffect(() => {
    if (failed) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/walkthroughs/${id}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { status?: string };
      if (data.status && data.status !== "pending") router.refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [id, failed, router]);

  return (
    <section className="pending" aria-live="polite">
      <p className="mono muted">{repo}</p>
      <h1>{title}</h1>
      {failed ? (
        <p className="error">This walkthrough couldn&apos;t be made: {failed}</p>
      ) : (
        <>
          <div className="wave" aria-hidden="true">
            <i /><i /><i /><i /><i />
          </div>
          <p className="muted">Reading the diff and writing the chapters. This usually takes under a minute.</p>
        </>
      )}
    </section>
  );
}
