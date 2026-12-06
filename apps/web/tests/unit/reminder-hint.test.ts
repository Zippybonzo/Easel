import { dateSuggestions, needsReminderHint } from "@/editor/natural-date";
import { describe, expect, it } from "vitest";

describe("the @remind menu stays open while a day is being typed", () => {
  it("has no date for the words on the way to one", () => {
    // These are what BlockNote sees as empty results, and it closes the menu after four.
    for (const query of ["remind me n", "remind me next", "remind me in", "remind me tomo"])
      expect(dateSuggestions(query)).toEqual([]);
  });

  it("asks for guidance only for a reminder query with nothing to show", () => {
    expect(needsReminderHint("remind me next", 0)).toBe(true);
    expect(needsReminderHint("Remind", 0)).toBe(true);
    expect(needsReminderHint("remind me next", 2)).toBe(false);
    expect(needsReminderHint("reminders", 0)).toBe(false);
    expect(needsReminderHint("nex", 0)).toBe(false);
  });
});
