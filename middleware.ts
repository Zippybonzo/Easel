import { FRAME_ALLOWLIST } from "@/lib/urls";
import { type NextRequest, NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const isEmbeddable =
    request.nextUrl.pathname.startsWith("/f/") || request.nextUrl.pathname.startsWith("/p/");

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline' https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss: https:",
    `frame-src 'self' ${FRAME_ALLOWLIST.join(" ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    isEmbeddable ? "frame-ancestors *" : "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("x-easel-path", request.nextUrl.pathname);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (!isEmbeddable) response.headers.set("x-frame-options", "DENY");
  return response;
}

// API responses are JSON, CSV, ICS or file bodies that never load scripts, so a per-request
// nonce and CSP buy nothing there; their static headers come from next.config.ts.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.svg|robots.txt|api/).*)"],
};
