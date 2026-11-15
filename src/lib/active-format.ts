/**
 * The date and time conventions in force for the person using this tab: their own choices, and
 * "Automatic" resolved from their browser. Set by the workspace provider from what the server
 * resolved (so the server render and the client agree), read by the date helpers in
 * `src/database/properties/date.ts`. Null outside the workspace shell (public pages, tests),
 * where those helpers fall back to the browser.
 */
export type ResolvedFormat = {
  timeZone: string;
  weekStart: 0 | 1;
  clock: "12" | "24";
  dateOrder: "dmy" | "mdy" | "ymd";
  /** Which of these the person chose themselves; the rest are "Automatic". */
  chosen: { timeZone: boolean; weekStart: boolean; clock: boolean; dateOrder: boolean };
};

let active: ResolvedFormat | null = null;

// Browser only: on the server this module is shared by every request, so one person's format
// must never be left here for another's render.
export function setActiveFormat(next: ResolvedFormat | null): void {
  if (typeof window !== "undefined") active = next;
}

export function activeFormat(): ResolvedFormat | null {
  return typeof window === "undefined" ? null : active;
}
