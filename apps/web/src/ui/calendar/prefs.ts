import { readStorage, writeStorage } from "@/lib/storage";

export type CalendarPrefs = {
  checked: string[] | null;
  /** Opt-in calendars (Mail) the member has ticked. Kept apart from `checked`, which may have
   * been saved with Mail in it just because Mail used to start ticked. */
  optedIn: string[];
  picked: Record<string, string>;
  mode: "month" | "week";
};

const keyFor = (workspaceId: string, userId: string) => `easel:calendar:${workspaceId}:${userId}`;

export function readPrefs(workspaceId: string, userId: string): CalendarPrefs {
  const fallback: CalendarPrefs = { checked: null, optedIn: [], picked: {}, mode: "month" };
  try {
    const raw = readStorage(keyFor(workspaceId, userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CalendarPrefs>;
    return {
      checked: Array.isArray(parsed.checked)
        ? parsed.checked.filter((id) => typeof id === "string")
        : null,
      optedIn: Array.isArray(parsed.optedIn)
        ? parsed.optedIn.filter((id) => typeof id === "string")
        : [],
      picked: parsed.picked && typeof parsed.picked === "object" ? parsed.picked : {},
      mode: parsed.mode === "week" ? "week" : "month",
    };
  } catch {
    return fallback;
  }
}

export function writePrefs(workspaceId: string, userId: string, prefs: CalendarPrefs): void {
  writeStorage(keyFor(workspaceId, userId), JSON.stringify(prefs));
}
