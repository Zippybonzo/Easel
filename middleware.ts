import { type NextRequest, NextResponse } from "next/server";

const FRAME_ALLOWLIST = [
  "https://www.youtube.com",
  "https://player.vimeo.com",
  "https://www.figma.com",
  "https://codepen.io",
  "https://www.google.com",
  "https://open.spotify.com",
  "https://platform.twitter.com",
  "https://www.loom.com",
  "https://miro.com",
  "https://w.soundcloud.com",
  "https://docs.google.com",
  "https://challenges.cloudflare.com",
];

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

  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (!isEmbeddable) response.headers.set("x-frame-options", "DENY");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.svg|api/files).*)"],
};
