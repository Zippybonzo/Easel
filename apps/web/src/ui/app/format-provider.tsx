"use client";

import { type ResolvedFormat, setActiveFormat } from "@/lib/active-format";
import {
  type FormatPrefs,
  LOCALE_COOKIE,
  TZ_COOKIE,
  readBrowser,
  resolveFormat,
  sameFormat,
} from "@/lib/personal-format";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

type FormatContextValue = {
  format: ResolvedFormat;
  prefs: FormatPrefs;
  /** What Automatic resolves to in this browser right now, for the settings labels. */
  automatic: ResolvedFormat;
  /** After saving new settings: applies them here at once, then re-renders server parts. */
  apply: (prefs: FormatPrefs) => void;
};

const FormatContext = createContext<FormatContextValue | null>(null);

const COOKIE_AGE = 60 * 60 * 24 * 365;

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${COOKIE_AGE}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

const cookieHas = (name: string, value: string) =>
  document.cookie.split("; ").includes(`${name}=${encodeURIComponent(value)}`);

/**
 * Puts the person's date and time conventions in force. The server resolved them from their
 * settings and the zone and locale this browser reported last time, so the first render matches
 * the server's. After mount the browser is asked again: when it says something new (first
 * visit, travel, a changed system locale) the cookies are updated and dates re-render once.
 */
export function FormatProvider({
  format: serverFormat,
  prefs: serverPrefs,
  weekStartFallback,
  onWeekStart,
  children,
}: {
  format: ResolvedFormat;
  prefs: FormatPrefs;
  weekStartFallback: 0 | 1;
  /** Calendars read the week from the workspace context; keeps it in step. */
  onWeekStart: (weekStart: 0 | 1) => void;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [prefs, setPrefs] = useState(serverPrefs);
  const [format, setFormat] = useState(serverFormat);
  const [browser, setBrowser] = useState<{ timeZone: string | null; locale: string | null }>({
    timeZone: null,
    locale: null,
  });
  // Set during render (browser only), so every date drawn in this render already follows it.
  setActiveFormat(format);

  useEffect(() => {
    setPrefs(serverPrefs);
    setFormat((prev) => (sameFormat(prev, serverFormat) ? prev : serverFormat));
  }, [JSON.stringify(serverPrefs), JSON.stringify(serverFormat)]);

  useEffect(() => {
    const now = readBrowser();
    setBrowser(now);
    let changed = false;
    if (now.timeZone && !cookieHas(TZ_COOKIE, now.timeZone)) {
      writeCookie(TZ_COOKIE, now.timeZone);
      changed = true;
    }
    if (now.locale && !cookieHas(LOCALE_COOKIE, now.locale)) {
      writeCookie(LOCALE_COOKIE, now.locale);
      changed = true;
    }
    if (!changed) return;
    const next = resolveFormat(serverPrefs, now, { weekStart: weekStartFallback });
    if (!sameFormat(next, serverFormat)) setFormat(next);
  }, []);

  useEffect(() => onWeekStart(format.weekStart), [format.weekStart]);

  useEffect(
    () => () => {
      setActiveFormat(null);
    },
    [],
  );

  const value = useMemo<FormatContextValue>(
    () => ({
      format,
      prefs,
      automatic: resolveFormat({}, browser.timeZone ? browser : readBrowser(), {
        weekStart: weekStartFallback,
      }),
      apply: (next) => {
        setPrefs(next);
        setFormat(resolveFormat(next, readBrowser(), { weekStart: weekStartFallback }));
        router.refresh();
      },
    }),
    [format, prefs, browser, weekStartFallback, router],
  );

  return <FormatContext.Provider value={value}>{children}</FormatContext.Provider>;
}

export function useFormat(): FormatContextValue | null {
  return useContext(FormatContext);
}
