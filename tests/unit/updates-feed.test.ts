import { dayLabel, groupUpdates } from "@/ui/app/updates-feed";
import { describe, expect, it } from "vitest";

const entry = (
  id: string,
  created_at: string,
  over: Partial<{ actor_id: string; page_id: string; kind: string }> = {},
) => ({
  id,
  kind: over.kind ?? "page.renamed",
  actor_id: over.actor_id ?? "ada",
  page_id: over.page_id ?? "p1",
  teamspace_id: null,
  created_at,
});

describe("dayLabel", () => {
  const now = new Date("2026-11-13T02:00:00Z");

  it("reads days in the viewer's time zone", () => {
    // 23:30 UTC on the 12th is already the 13th in Berlin, and still the 12th in New York.
    expect(dayLabel("2026-11-12T23:30:00Z", now, "Europe/Berlin")).toBe("Today");
    expect(dayLabel("2026-11-12T23:30:00Z", now, "UTC")).toBe("Yesterday");
    expect(dayLabel("2026-11-12T23:30:00Z", now, "America/New_York")).toBe("Today");
  });

  it("buckets the past week and earlier", () => {
    expect(dayLabel("2026-11-09T12:00:00Z", now, "UTC")).toBe("Previous 7 days");
    expect(dayLabel("2026-10-01T12:00:00Z", now, "UTC")).toBe("Earlier");
  });
});

describe("groupUpdates", () => {
  const now = new Date("2026-11-13T12:00:00Z");

  it("folds a burst of the same change into one line with a count", () => {
    const groups = groupUpdates(
      [
        entry("1", "2026-11-13T11:00:00Z"),
        entry("2", "2026-11-13T10:59:00Z"),
        entry("3", "2026-11-13T10:58:00Z", { actor_id: "kit" }),
        entry("4", "2026-11-13T10:57:00Z"),
      ],
      now,
      "UTC",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]![1].map((r) => [r.entry.id, r.count])).toEqual([
      ["1", 2],
      ["3", 1],
      ["4", 1],
    ]);
  });

  it("starts a new group for each day", () => {
    const groups = groupUpdates(
      [entry("1", "2026-11-13T11:00:00Z"), entry("2", "2026-11-12T11:00:00Z")],
      now,
      "UTC",
    );
    expect(groups.map(([label]) => label)).toEqual(["Today", "Yesterday"]);
  });
});
