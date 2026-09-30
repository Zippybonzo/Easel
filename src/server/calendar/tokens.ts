import { sha256Hex } from "@/lib/hash";

export const FEED_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateFeedToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const hashFeedToken = (token: string): Promise<string> => sha256Hex(token);

export function tokenFromSegment(segment: string): string | null {
  const token = segment.endsWith(".ics") ? segment.slice(0, -4) : segment;
  return FEED_TOKEN_PATTERN.test(token) ? token : null;
}
