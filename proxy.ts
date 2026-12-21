import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "cc_session";

/**
 * Runtime Content-Security-Policy (Next.js 16 "proxy", formerly middleware).
 * Computed per request so the R2 endpoint from the runtime environment is honoured
 * (next.config headers are frozen at build time). The browser PUTs video parts straight
 * to R2, so connect-src must include the R2 origin. 'unsafe-inline' for scripts is what
 * Next.js needs without a nonce setup; the directives that protect this app are
 * connect-src, media-src, frame-ancestors and form-action.
 */
function buildCsp(): string {
  const r2Origins = ["https://*.r2.cloudflarestorage.com"];
  if (process.env.R2_ENDPOINT) {
    try {
      r2Origins.push(new URL(process.env.R2_ENDPOINT).origin);
    } catch {
      /* env validation reports malformed endpoints elsewhere */
    }
  }
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `media-src 'self' blob: mediastream: ${r2Origins.join(" ")}`,
    `connect-src 'self' ${r2Origins.join(" ")}`,
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const res = NextResponse.next();
  res.headers.set("Content-Security-Policy", buildCsp());
  // Keep the web sign-in cookie alive while the site is used: every page load re-issues it for a full
  // SESSION_TTL_HOURS (the server pushes the session's own expiry forward too; an unknown token is still
  // rejected by the server, so re-issuing it grants nothing).
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token && token.length <= 200) {
    const hours = Number(process.env.SESSION_TTL_HOURS) || 24 * 90;
    res.cookies.set({
      name: SESSION_COOKIE,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: hours * 3600,
    });
  }
  return res;
}

export const config = {
  // Pages only; API responses are JSON and do not need a CSP.
  matcher: ["/((?!api/|_next/|favicon.ico|icon.svg|apple-touch-icon.png|manifest.webmanifest).*)"],
};
