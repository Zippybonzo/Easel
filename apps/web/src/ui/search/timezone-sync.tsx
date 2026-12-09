"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { runtimeZone } from "./search-params";

/** Name of the cookie that carries the viewer's IANA zone to the server. */
export const TIMEZONE_COOKIE = "tz";

/**
 * Keeps the viewer's zone in a cookie, so the server's first render counts "today" and custom
 * days where the viewer is. Refreshes the page once when the cookie was missing or stale.
 */
export function TimezoneSync({ current }: { current: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const zone = runtimeZone();
    if (zone === current) return;
    document.cookie = `${TIMEZONE_COOKIE}=${encodeURIComponent(zone)}; Path=/; Max-Age=31536000; SameSite=Lax`;
    router.refresh();
  }, [current, router]);
  return null;
}
