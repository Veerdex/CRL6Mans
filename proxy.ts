import { NextRequest, NextResponse } from "next/server";
import {
  decrypt,
  renewSession,
  sessionCookieOptions,
  shouldRenewSession,
  type RenewedSession,
} from "@/app/lib/session";
import { getBaseUrl } from "@/app/lib/base-url";

const protectedRoutes = ["/dashboard"];

// Content-Security-Policy. Scripts are locked to same-origin plus a per-request
// nonce (Next.js stamps the nonce onto its own inline bootstrap scripts), so an
// injected <script> can't run. Inline styles are allowed because the app uses
// React style props and a background-image throughout; styles can't execute JS.
// Images allow https/data/blob to cover Supabase logos, Discord avatars, and
// canvas output. Media additionally allows Vercel Blob storage for uploaded
// sponsor video. Connect additionally allows vercel.com and Vercel Blob
// storage: client-side sponsor uploads (@vercel/blob/client) PUT the file
// bytes directly from the browser to https://vercel.com/api/blob (the actual
// upload API host), while the storage subdomain only serves the finished
// asset back out — both need to be reachable, bypassing the app server for
// the upload itself. Everything else (fonts, workers) is same-origin.
function buildCsp(nonce: string): string {
  // 'wasm-unsafe-eval' lets @react-pdf/renderer compile its WebAssembly layout
  // engine (for PDF export) without permitting general eval(). 'unsafe-eval' is
  // added only in dev — React's Fast Refresh/DevTools use eval() to reconstruct
  // stack traces, but production React never calls it, so prod stays strict.
  const scriptSrc = process.env.NODE_ENV === "production"
    ? `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval' https://va.vercel-scripts.com`
    : `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval' 'unsafe-eval' https://va.vercel-scripts.com`;
  return [
    `default-src 'self'`,
    scriptSrc,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' blob: data: https:`,
    `font-src 'self'`,
    `connect-src 'self' https://vercel.com https://*.public.blob.vercel-storage.com`,
    `media-src 'self' blob: https://*.public.blob.vercel-storage.com`,
    `worker-src 'self'`,
    `manifest-src 'self'`,
    // 'self' is for the game at /send-it/, which /dashboard/game frames; the four hosts
    // are the clip platforms the Media tab embeds. frame-src governs what a page of ours
    // may embed, so leaving 'self' out blocked our own document as flatly as a stranger's.
    `frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com https://medal.tv https://streamable.com https://clips.twitch.tv`,
    `frame-ancestors 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `object-src 'none'`,
  ].join("; ");
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;

  // Force every request onto the one canonical host first. Session and
  // oauth_state cookies are host-scoped (no `domain` attribute), so landing on
  // a different hostname than the one DISCORD_REDIRECT_URI/NEXT_PUBLIC_BASE_URL
  // is pinned to makes the site look logged out and breaks the OAuth state
  // check (cookie set on the old host never reaches the callback on the
  // canonical one). Gated to the Production environment so preview
  // deployments (which share NEXT_PUBLIC_BASE_URL but run on their own
  // *.vercel.app host) aren't bounced to production.
  if (process.env.VERCEL_ENV === "production") {
    const canonicalHost = new URL(getBaseUrl(`https://${req.nextUrl.host}`)).host;
    if (req.nextUrl.host !== canonicalHost) {
      const url = req.nextUrl.clone();
      url.host = canonicalHost;
      url.protocol = "https:";
      return NextResponse.redirect(url, 308);
    }
  }

  if (path.startsWith("/api")) return NextResponse.next();

  const isProtected = protectedRoutes.some((r) => path.startsWith(r));

  let session = await decrypt(req.cookies.get("session")?.value);

  // Login stamps a fixed expiry and nothing else ever re-issues it, so without
  // a sliding renewal a player is signed out on a timer that started whenever
  // they last logged in, no matter how much they've used the site since — and
  // once per browser, because the cookie is per-browser.
  let renewed: RenewedSession | null = null;
  let revoked = false;
  if (session && shouldRenewSession(session)) {
    renewed = await renewSession(session);
    if (!renewed) {
      revoked = true;
      session = null;
    }
  }

  // Only touches the cookie when there's something to say, so an anonymous
  // visitor isn't handed a pointless Set-Cookie on every page.
  const applySession = (res: NextResponse) => {
    if (renewed) res.cookies.set("session", renewed.token, sessionCookieOptions(renewed.expiresAt));
    else if (revoked) res.cookies.delete("session");
    return res;
  };

  if (isProtected && !session?.userId) {
    return applySession(NextResponse.redirect(new URL("/login", req.nextUrl)));
  }

  if (path === "/login" && session?.userId) {
    return applySession(NextResponse.redirect(new URL("/dashboard", req.nextUrl)));
  }

  // Fresh nonce per request. It's passed in via the request headers so the
  // renderer can read it, and set on the response so the browser enforces it.
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  return applySession(response);
}

export const config = {
  matcher: [
    // Run on all pages except static assets and API routes. Skip prefetch
    // requests so a throwaway nonce isn't generated for them.
    // replay-analyzer.html is a standalone static tool (public/) with its
    // own inline <script> and no server templating to carry a CSP nonce
    // into, so it's excluded here the same way favicon.ico is. send-it/ is
    // the same case and then some: a built game of its own, whose ~20 art and
    // audio files would each pay for a JWT verify and a CSP build, and whose
    // document would inherit a frame-ancestors 'none' that refuses the very
    // page framing it. Its X-Frame-Options comes from next.config.ts instead.
    // Everything else in the list after it is the rest of public/ plus the
    // generated manifest: files under public/ are NOT covered by the
    // _next/static exclusions, so without naming them every emblem, avatar
    // border and logo request was paying for a JWT verify, a UUID and a CSP
    // build it has no use for. Keep this in sync with public/.
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|replay-analyzer.html|send-it/|sw.js|manifest.webmanifest|avatar-borders/|format-emblems/|crl-logo.png|crl-logo-tile.png|supporter-badge.png|file.svg|globe.svg|next.svg|vercel.svg|window.svg).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
    // Also run (host-canonicalization only, see the early return above) on the
    // two Discord OAuth routes, since those are exactly where a host mismatch
    // breaks the state-cookie check.
    "/api/auth/discord",
    "/api/auth/discord/callback",
  ],
};
