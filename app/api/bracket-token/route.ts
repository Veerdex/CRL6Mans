import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { decrypt } from "@/app/lib/session";
import { mintBracketReaderToken } from "@/app/lib/bracket-reader";

// Renews the live bracket's Supabase token once it expires — about one call per
// open Season tab per hour, the only Vercel traffic live updates cause.
export async function GET() {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const token = await mintBracketReaderToken(session.userId);
  if (!token) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
}
