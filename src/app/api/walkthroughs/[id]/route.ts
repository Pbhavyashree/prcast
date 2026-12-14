import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { problem } from "@/server/http";
import { getWalkthrough } from "@/server/walkthroughs";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return problem(404, "Walkthrough not found.");
  const row = await getWalkthrough(await getDb(), id);
  if (!row) return problem(404, "Walkthrough not found.");
  return NextResponse.json({ id: row.id, status: row.status, error: row.error, title: row.title, walkthrough: row.walkthrough });
}
