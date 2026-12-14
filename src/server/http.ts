import { NextResponse } from "next/server";

export function problem(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/** Sliding-window rate limit per key, in memory (one instance). */
const windows = new Map<string, number[]>();
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (windows.get(key) ?? []).filter((t) => now - t < windowMs);
  const ok = recent.length < limit;
  if (ok) recent.push(now);
  windows.set(key, recent);
  return ok;
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}
