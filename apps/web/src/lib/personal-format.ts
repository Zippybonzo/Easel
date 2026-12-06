import { localeDateOrder, localeUses12Hour, localeWeekStart } from "@/database/properties/date";
import type { ResolvedFormat } from "./active-format";

/**
 * A person's own date and time settings (`users.prefs_json.format`). A missing field means
 * "Automatic": resolved from their browser, which reports its zone and locale once in two
 * cookies so the server renders dates the same way the client will.
 */
export type FormatPrefs = {
  timeZone?: string;
  weekStart?: 0 | 1;
  clock?: "12" | "24";
  dateOrder?: "dmy" | "mdy" | "ymd";
};

/** The browser's own zone, reported by the client (also read by Home before this setting existed). */
export const TZ_COOKIE = "easel-tz";
/** The browser's locale (`Intl.DateTimeFormat().resolvedOptions().locale`). */
export const LOCALE_COOKIE = "easel-locale";

export const DATE_ORDERS = ["dmy", "mdy", "ymd"] as const;

export function validTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || !zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function validLocale(locale: unknown): locale is string {
  if (typeof locale !== "string" || !locale || locale.length > 64) return false;
  try {
    new Intl.Locale(locale);
    return true;
  } catch {
    return false;
  }
}

/** Keeps only valid fields, so anything stored or sent that isn't understood reads as Automatic. */
export function normalizeFormatPrefs(raw: unknown): FormatPrefs {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: FormatPrefs = {};
  if (validTimeZone(input.timeZone)) out.timeZone = input.timeZone;
  if (input.weekStart === 0 || input.weekStart === 1) out.weekStart = input.weekStart;
  if (input.clock === "12" || input.clock === "24") out.clock = input.clock;
  if ((DATE_ORDERS as readonly unknown[]).includes(input.dateOrder))
    out.dateOrder = input.dateOrder as FormatPrefs["dateOrder"];
  return out;
}

/** What the browser says, when it has said anything. */
export type BrowserReport = { timeZone?: string | null; locale?: string | null };

/**
 * Each setting: the person's choice, else what their browser's zone and locale call for. With no
 * report yet (a first visit), UTC and the workspace's week, then the client corrects it once.
 */
export function resolveFormat(
  prefs: FormatPrefs,
  browser: BrowserReport,
  fallback: { weekStart?: 0 | 1 } = {},
): ResolvedFormat {
  const zone = validTimeZone(browser.timeZone) ? browser.timeZone : null;
  const locale = validLocale(browser.locale) ? browser.locale : null;
  return {
    timeZone: prefs.timeZone ?? zone ?? "UTC",
    weekStart: prefs.weekStart ?? (locale ? localeWeekStart(locale) : (fallback.weekStart ?? 1)),
    clock: prefs.clock ?? (locale ? (localeUses12Hour(locale) ? "12" : "24") : "24"),
    dateOrder: prefs.dateOrder ?? (locale ? localeDateOrder(locale) : "dmy"),
    chosen: {
      timeZone: !!prefs.timeZone,
      weekStart: prefs.weekStart !== undefined,
      clock: !!prefs.clock,
      dateOrder: !!prefs.dateOrder,
    },
  };
}

export const sameFormat = (a: ResolvedFormat, b: ResolvedFormat) =>
  a.timeZone === b.timeZone &&
  a.weekStart === b.weekStart &&
  a.clock === b.clock &&
  a.dateOrder === b.dateOrder &&
  a.chosen.dateOrder === b.chosen.dateOrder;

/** The browser's own zone and locale, read on the client. */
export function readBrowser(): { timeZone: string | null; locale: string | null } {
  try {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return { timeZone: options.timeZone || null, locale: options.locale || null };
  } catch {
    return { timeZone: null, locale: null };
  }
}

export const WEEKDAY_NAMES = ["Sunday", "Monday"] as const;

export const DATE_ORDER_LABELS: Record<(typeof DATE_ORDERS)[number], string> = {
  dmy: "Day, month, year",
  mdy: "Month, day, year",
  ymd: "Year, month, day",
};
