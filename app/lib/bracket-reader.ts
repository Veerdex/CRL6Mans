import { cache } from "react";
import { cookies } from "next/headers";
import { SignJWT } from "jose";
import { decrypt } from "./session";
import { isModerator } from "./players";
import { supabaseAdmin } from "./supabase";

// The browser polls Supabase for bracket changes without going through Vercel
// (scripts/live-bracket-migration.sql). It does so as bracket_reader, a role that
// can execute bracket_version() and bracket_snapshot() and nothing else, so this
// token is read-only by construction. `staff` is what bracket_snapshot checks to
// keep a running test tournament from anyone who couldn't see its pages.
const TOKEN_TTL_SECONDS = 60 * 60;

export type LiveReaderConfig = {
  url: string;
  apiKey: string;
  token: string;
};

export type LiveBracketConfig = LiveReaderConfig & { version: number };

export async function mintBracketReaderToken(discordId: string): Promise<string | null> {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) return null;
  return new SignJWT({ role: "bracket_reader", staff: await isModerator(discordId) })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(discordId)
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(secret));
}

// For pages that only watch a hash (scripts/live-refresh-migration.sql): the
// client takes its first poll as the baseline, so no version is read here.
export const liveReaderConfig = cache(async (): Promise<LiveReaderConfig | null> => {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) return null;
  const token = await mintBracketReaderToken(session.userId);
  if (!token) return null;
  return { url: process.env.NEXT_PUBLIC_SUPABASE_URL!, apiKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, token };
});

// Null leaves the bracket static, as it was before live updates — which is also
// what a deploy without SUPABASE_JWT_SECRET gets. The version is read before the
// view's own match query, so a change landing between the two shows up as a newer
// version on the first poll rather than being missed.
export const liveBracketConfig = cache(async (): Promise<LiveBracketConfig | null> => {
  const session = await decrypt((await cookies()).get("session")?.value);
  if (!session?.userId) return null;
  const [token, { data, error }] = await Promise.all([
    mintBracketReaderToken(session.userId),
    supabaseAdmin.from("bracket_version").select("version").eq("id", 1).maybeSingle(),
  ]);
  if (!token || error || !data) return null;
  return {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
    apiKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    token,
    version: Number(data.version),
  };
});
