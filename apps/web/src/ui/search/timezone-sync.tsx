"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { runtimeZone } from "./search-params";

/** Name of the cookie that carries the viewer's IANA zone to the server. */
export const TIMEZONE_COOKIE = "tz";

/** The raw value of a cookie as the browser holds it, or null when it is not set. */
function cookieValue(name: string): string | null {
  for (const part of document.cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/**
 * Keeps the viewer's zone in a cookie, so the server's first render counts "today" and custom
 * days where the viewer is. Refreshes the page once when the cookie is missing or differs from
 * the browser's zone. It compares with the cookie itself, not with what the server made of it:
 * a zone the server rejects would otherwise be rewritten and refreshed on every visit.
 */
export function TimezoneSync() {
  const router = useRouter();
  useEffect(() => {
    const encoded = encodeURIComponent(runtimeZone());
    if (cookieValue(TIMEZONE_COOKIE) === encoded) return;
    document.cookie = `${TIMEZONE_COOKIE}=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax`;
    router.refresh();
  }, [router]);
  return null;
}
