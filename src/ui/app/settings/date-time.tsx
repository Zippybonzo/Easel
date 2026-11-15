"use client";

import { ApiError, apiPatch } from "@/lib/fetcher";
import {
  DATE_ORDERS,
  DATE_ORDER_LABELS,
  type FormatPrefs,
  WEEKDAY_NAMES,
} from "@/lib/personal-format";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useMemo } from "react";
import { useFormat } from "../format-provider";
import { SettingsRow, SettingsSection } from "./primitives";

const AUTO = "auto";

const EXAMPLE = Date.UTC(2026, 10, 14, 13, 0);

/** "14/11/2026", in the given order, so each choice shows what it looks like. */
const orderExample = (order: (typeof DATE_ORDERS)[number]) =>
  order === "mdy" ? "11/14/2026" : order === "ymd" ? "2026/11/14" : "14/11/2026";

/** "GMT+1" for a zone right now. */
function offsetOf(zone: string): string {
  try {
    return (
      new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(new Date())
        .find((p) => p.type === "timeZoneName")?.value ?? ""
    );
  } catch {
    return "";
  }
}

function allZones(current: string[]): string[] {
  let zones: string[] = [];
  try {
    zones =
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.(
        "timeZone",
      ) ?? [];
  } catch {}
  // A zone in use is always offered, even if this browser's list lacks it ("UTC" often is).
  return [...new Set([...current.filter(Boolean), "UTC", ...zones])].sort();
}

const label = (main: string, detail?: string) => (
  <span className="flex items-baseline gap-1.5">
    <span>{main}</span>
    {detail ? <span className="text-[var(--text-tertiary)]">{detail}</span> : null}
  </span>
);

/**
 * Time zone, start of week, clock and date order. Each one starts on Automatic, which reads the
 * browser and says what it found ("Automatic · Europe/London"); picking anything else fixes it.
 */
export function DateTimeSettings() {
  const ctx = useFormat();
  const { toast } = useToast();
  const auto = ctx?.automatic;
  const prefs = ctx?.prefs ?? {};
  const zones = useMemo(
    () => allZones([prefs.timeZone ?? "", auto?.timeZone ?? ""]),
    [prefs.timeZone, auto?.timeZone],
  );
  if (!ctx || !auto) return null;

  const save = async (patch: Partial<Record<keyof FormatPrefs, unknown>>) => {
    const next = { ...prefs, ...patch } as Record<string, unknown>;
    for (const key of Object.keys(next)) if (next[key] === null) delete next[key];
    const before = prefs;
    ctx.apply(next as FormatPrefs);
    try {
      await apiPatch("/api/me/prefs", {
        format: {
          timeZone: next.timeZone ?? null,
          weekStart: next.weekStart ?? null,
          clock: next.clock ?? null,
          dateOrder: next.dateOrder ?? null,
        },
      });
    } catch (e) {
      ctx.apply(before);
      toast(e instanceof ApiError ? e.message : "Couldn’t save that", { tone: "error" });
    }
  };

  const clockExample = (clock: "12" | "24") =>
    new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hourCycle: clock === "12" ? "h12" : "h23",
      timeZone: "UTC",
    }).format(EXAMPLE);

  return (
    <SettingsSection
      title="Date and time"
      description="Automatic follows this browser, so dates look right wherever you sign in."
    >
      <SettingsRow
        label="Time zone"
        description="Times, reminders and “today” follow it."
        control={
          <Select
            aria-label="Time zone"
            value={prefs.timeZone ?? AUTO}
            onValueChange={(v) => void save({ timeZone: v === AUTO ? null : v })}
            options={[
              { value: AUTO, label: label("Automatic", `· ${auto.timeZone}`) },
              ...zones.map((zone) => ({
                value: zone,
                label: label(zone.replaceAll("_", " "), offsetOf(zone)),
              })),
            ]}
          />
        }
      />
      <SettingsRow
        label="Start of week"
        description="Calendars and date pickers begin on this day."
        control={
          <Select
            aria-label="Start of week"
            value={prefs.weekStart === undefined ? AUTO : String(prefs.weekStart)}
            onValueChange={(v) => void save({ weekStart: v === AUTO ? null : Number(v) })}
            options={[
              { value: AUTO, label: label("Automatic", `· ${WEEKDAY_NAMES[auto.weekStart]}`) },
              { value: "1", label: "Monday" },
              { value: "0", label: "Sunday" },
            ]}
          />
        }
      />
      <SettingsRow
        label="Clock"
        control={
          <Select
            aria-label="Clock"
            value={prefs.clock ?? AUTO}
            onValueChange={(v) => void save({ clock: v === AUTO ? null : v })}
            options={[
              {
                value: AUTO,
                label: label("Automatic", `· ${auto.clock}-hour`),
              },
              { value: "12", label: label("12-hour", clockExample("12")) },
              { value: "24", label: label("24-hour", clockExample("24")) },
            ]}
          />
        }
      />
      <SettingsRow
        label="Date order"
        description="How dates are written and read when you type them."
        control={
          <Select
            aria-label="Date order"
            value={prefs.dateOrder ?? AUTO}
            onValueChange={(v) => void save({ dateOrder: v === AUTO ? null : v })}
            options={[
              {
                value: AUTO,
                label: label("Automatic", `· ${orderExample(auto.dateOrder)}`),
              },
              ...DATE_ORDERS.map((order) => ({
                value: order,
                label: label(DATE_ORDER_LABELS[order], orderExample(order)),
              })),
            ]}
          />
        }
      />
    </SettingsSection>
  );
}
