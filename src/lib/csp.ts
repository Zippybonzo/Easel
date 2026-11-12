// Embeds are arbitrary https sites, as in Notion, so frame-src admits any https origin.
// Isolation comes from the iframe itself: every embed is sandboxed (see EMBED_SANDBOX),
// carries a strict referrer policy, and same-origin sources are never framed.
export const FRAME_SOURCES = ["'self'", "https:"] as const;

export function contentSecurityPolicy({
  nonce,
  embeddable,
}: {
  nonce: string;
  embeddable: boolean;
}): string {
  const devEval = process.env.NODE_ENV !== "production" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline'${devEval} https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss: https:",
    `frame-src ${FRAME_SOURCES.join(" ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    embeddable ? "frame-ancestors *" : "frame-ancestors 'none'",
  ].join("; ");
}
