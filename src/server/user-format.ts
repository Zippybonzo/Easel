import {
  type FormatPrefs,
  LOCALE_COOKIE,
  TZ_COOKIE,
  normalizeFormatPrefs,
  resolveFormat,
} from "@/lib/personal-format";
import { cookies } from "next/headers";
import { cache } from "react";
import { readUserPrefs } from "./db/queries/user-prefs";

const cookieValue = (raw: string | undefined): string | null => {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

/**
 * The viewer's date and time conventions for a server render: their own settings, and for each
 * one left on Automatic, what their browser reported (cookies set by the workspace provider).
 * `known` is false for the zone when neither a setting nor a report exists yet, so a screen can
 * leave a time-of-day decision to the client instead of guessing UTC.
 * Cached per request.
 */
export const viewerFormat = cache(async (userId: string, workspaceWeekStart?: 0 | 1) => {
  const [stored, jar] = await Promise.all([readUserPrefs(userId), cookies()]);
  const prefs: FormatPrefs = normalizeFormatPrefs(stored.format);
  const browser = {
    timeZone: cookieValue(jar.get(TZ_COOKIE)?.value),
    locale: cookieValue(jar.get(LOCALE_COOKIE)?.value),
  };
  const format = resolveFormat(prefs, browser, { weekStart: workspaceWeekStart });
  return { prefs, format, zoneKnown: !!prefs.timeZone || !!browser.timeZone };
});
