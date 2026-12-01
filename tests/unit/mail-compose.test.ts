import {
  formatSendAt,
  mentionsMissingAttachment,
  nextMonday,
  parseClock,
  schedulePresets,
} from "@/ui/mail/compose/schedule";
import { describe, expect, it } from "vitest";

// Local-time dates: the presets are about the member's own clock.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

describe("schedulePresets", () => {
  it("offers an hour from now, tomorrow 8:00 and Monday 8:00", () => {
    const now = at(2026, 12, 2, 14, 25); // a Wednesday
    const presets = schedulePresets(now);
    expect(presets.map((p) => p.key)).toEqual(["hour", "tomorrow", "monday"]);
    expect(presets[0]!.at.getHours()).toBe(15);
    expect(presets[1]!.at).toEqual(at(2026, 12, 3, 8));
    expect(presets[2]!.at).toEqual(at(2026, 12, 7, 8));
  });
  it("drops Monday when Monday is tomorrow", () => {
    const sunday = at(2026, 12, 6, 10);
    expect(schedulePresets(sunday).map((p) => p.key)).toEqual(["hour", "tomorrow"]);
  });
  it("a Monday's next Monday is a week on", () => {
    expect(nextMonday(at(2026, 12, 7, 9)).getDate()).toBe(14);
  });
});

describe("formatSendAt", () => {
  const now = at(2026, 12, 2, 10);
  it("reads like a person would say it", () => {
    expect(formatSendAt(at(2026, 12, 2, 16, 30), now)).toBe("Today 16:30");
    expect(formatSendAt(at(2026, 12, 3, 8), now)).toBe("Tomorrow 8:00");
    expect(formatSendAt(at(2026, 12, 7, 8), now)).toBe("Mon 8:00");
    expect(formatSendAt(at(2026, 12, 20, 9, 5), now)).toBe("20 Dec 9:05");
    expect(formatSendAt(at(2027, 1, 12, 8), now)).toBe("12 Jan 2027 8:00");
  });
});

describe("parseClock", () => {
  it("takes the ways people type a time", () => {
    expect(parseClock("8")).toEqual({ h: 8, m: 0 });
    expect(parseClock("8:30")).toEqual({ h: 8, m: 30 });
    expect(parseClock("0830")).toEqual({ h: 8, m: 30 });
    expect(parseClock("8.30pm")).toEqual({ h: 20, m: 30 });
    expect(parseClock("12am")).toEqual({ h: 0, m: 0 });
    expect(parseClock("25:00")).toBeNull();
    expect(parseClock("soon")).toBeNull();
  });
});

describe("mentionsMissingAttachment", () => {
  it("notices a promised file that isn't there", () => {
    expect(mentionsMissingAttachment("Invoice attached", "", 0)).toBe(true);
    expect(mentionsMissingAttachment("", "Please find the attachment below", 0)).toBe(true);
    expect(mentionsMissingAttachment("", "The contract is enclosed.", 0)).toBe(true);
  });
  it("is quiet when something is attached or nothing is promised", () => {
    expect(mentionsMissingAttachment("Invoice attached", "", 1)).toBe(false);
    expect(mentionsMissingAttachment("Lunch?", "Are you free on Friday?", 0)).toBe(false);
  });
  it("errs on the side of asking: it is only a confirm", () => {
    expect(mentionsMissingAttachment("", "I'm attaching great importance to this", 0)).toBe(true);
  });
});
