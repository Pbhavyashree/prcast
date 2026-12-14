import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { Pending } from "@/components/Pending";
import { Player } from "@/components/Player";
import { playerData } from "@/server/view";
import { getWalkthrough } from "@/server/walkthroughs";

export const dynamic = "force-dynamic";

async function load(id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return getWalkthrough(await getDb(), id);
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const row = await load((await params).id);
  return row ? { title: `${row.title} · PRcast`, description: `Listen to a walkthrough of ${row.owner}/${row.repo}#${row.prNumber}.` } : {};
}

export default async function WalkthroughPage({ params }: { params: Promise<{ id: string }> }) {
  const row = await load((await params).id);
  if (!row) notFound();
  if (row.status !== "ready") return <Pending id={row.id} title={row.title} repo={`${row.owner}/${row.repo}#${row.prNumber}`} failed={row.status === "failed" ? (row.error ?? "Unknown error") : null} />;
  const data = await playerData(row);
  if (!data) notFound();
  return <Player data={data} />;
}
