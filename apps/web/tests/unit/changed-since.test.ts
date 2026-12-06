import {
  changedSinceVisit,
  leadWithChanged,
  shortAgo,
  shortAgoBare,
  shortName,
} from "@/lib/changed-since";
import { describe, expect, it } from "vitest";

const page = (over: Partial<Parameters<typeof changedSinceVisit>[0]> = {}) => ({
  visited_at: "2026-11-10T10:00:00.000Z",
  last_edited_at: "2026-11-11T10:00:00.000Z",
  last_edited_by: "sam",
  ...over,
});

describe("changed since you looked", () => {
  it("flags someone else's edit after your last visit", () => {
    expect(changedSinceVisit(page(), "me")).toBe(true);
    expect(changedSinceVisit(page({ last_edited_by: "me" }), "me")).toBe(false);
    expect(changedSinceVisit(page({ last_edited_at: "2026-11-09T10:00:00.000Z" }), "me")).toBe(
      false,
    );
    expect(changedSinceVisit(page({ last_edited_by: null }), "me")).toBe(false);
    expect(changedSinceVisit(page({ visited_at: null }), "me")).toBe(false);
  });

  it("leads with changed pages, without repeats, up to the limit", () => {
    const rows = leadWithChanged(
      [{ id: "b" }, { id: "d" }],
      [{ id: "a" }, { id: "b" }, { id: "c" }],
      4,
    );
    expect(rows.map((r) => [r.id, r.changed_since_visit])).toEqual([
      ["b", true],
      ["d", true],
      ["a", false],
      ["c", false],
    ]);
    expect(leadWithChanged([{ id: "b" }], [{ id: "a" }], 1).map((r) => r.id)).toEqual(["b"]);
  });

  it("says who and when, briefly", () => {
    expect(shortName("Sam Rivera")).toBe("Sam");
    expect(shortName("  kit ")).toBe("kit");
    expect(shortName(null)).toBe("Someone");
    const now = Date.parse("2026-11-13T12:00:00.000Z");
    const ago = (ms: number) => shortAgo(new Date(now - ms).toISOString(), now);
    expect(ago(20_000)).toBe("just now");
    expect(ago(5 * 60_000)).toBe("5m ago");
    expect(ago(2 * 3_600_000)).toBe("2h ago");
    expect(ago(3 * 86_400_000)).toBe("3d ago");
    expect(ago(15 * 86_400_000)).toBe("2w ago");
    expect(ago(120 * 86_400_000)).toBe("4mo ago");
    expect(ago(400 * 86_400_000)).toBe("1y ago");
    expect(shortAgo(new Date(now + 60_000).toISOString(), now)).toBe("just now");
  });
});

describe("shortAgoBare", () => {
  const now = Date.parse("2026-11-13T12:00:00Z");
  const bare = (ms: number) => shortAgoBare(new Date(now - ms).toISOString(), now);
  it("drops the word ago so a card has room for the time", () => {
    expect(bare(10_000)).toBe("now");
    expect(bare(5 * 60_000)).toBe("5m");
    expect(bare(3 * 3_600_000)).toBe("3h");
    expect(bare(2 * 86_400_000)).toBe("2d");
  });
});
