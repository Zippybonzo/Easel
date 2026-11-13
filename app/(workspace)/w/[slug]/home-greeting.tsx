"use client";

import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { TZ_COOKIE } from "./tz";

export function greetingFor(hour: number): string {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const subscribe = (onChange: () => void) => {
  const timer = setInterval(onChange, 60_000);
  return () => clearInterval(timer);
};

export function HomeGreeting({
  name,
  serverHour,
  subline,
}: {
  name: string;
  /** The hour in the viewer's zone when the server knows it (from TZ_COOKIE), else null. */
  serverHour: number | null;
  subline?: ReactNode;
}) {
  const hour = useSyncExternalStore<number | null>(
    subscribe,
    () => new Date().getHours(),
    () => serverHour,
  );

  useEffect(() => {
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone && !document.cookie.includes(`${TZ_COOKIE}=${encodeURIComponent(zone)}`))
        document.cookie = `${TZ_COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=31536000; samesite=lax`;
    } catch {}
  }, []);

  return (
    <div className="mb-8 text-center">
      <h1
        className={`text-[28px] font-bold leading-[1.2] tracking-[-0.01em] [text-wrap:balance]${hour === null ? " invisible" : ""}`}
      >
        {greetingFor(hour ?? 12)}, {name}
      </h1>
      {subline ? (
        <p className="mt-1.5 text-[14px] text-[var(--text-secondary)] [text-wrap:balance]">
          {subline}
        </p>
      ) : null}
    </div>
  );
}
