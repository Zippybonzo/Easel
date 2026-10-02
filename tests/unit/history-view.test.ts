import { dayLabel, groupByDay, reasonLabel, versionPhrase } from "@/ui/history/format";
import { buildView, changeSummary } from "@/ui/history/view";
import { describe, expect, it } from "vitest";

const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();
const now = new Date(2026, 9, 2, 15);

describe("history labels", () => {
  it("names days relative to today in local time", () => {
    expect(dayLabel(local(2026, 10, 2, 0), now, "en-US")).toBe("Today");
    expect(dayLabel(local(2026, 10, 1, 23), now, "en-US")).toBe("Yesterday");
    expect(dayLabel(local(2026, 9, 28), now, "en-US")).toBe("Monday, September 28");
    expect(dayLabel(local(2025, 12, 31), now, "en-US")).toBe("Wednesday, December 31, 2025");
  });

  it("lowercases only relative days mid-sentence", () => {
    expect(versionPhrase(local(2026, 10, 2, 9), now, "en-US")).toBe("today at 9:00 AM");
    expect(versionPhrase(local(2026, 9, 28, 9), now, "en-US")).toBe(
      "Monday, September 28 at 9:00 AM",
    );
  });

  it("groups consecutive versions by local day", () => {
    const groups = groupByDay(
      [
        { createdAt: local(2026, 10, 2, 14) },
        { createdAt: local(2026, 10, 2, 9) },
        { createdAt: local(2026, 10, 1, 18) },
      ],
      now,
      "en-US",
    );
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ["Today", 2],
      ["Yesterday", 1],
    ]);
  });

  it("describes why a version exists", () => {
    expect(reasonLabel("interval")).toBeNull();
    expect(reasonLabel("manual")).toBe("Saved manually");
    expect(reasonLabel("pre_restore")).toBe("Before a restore");
  });
});

describe("buildView", () => {
  const para = (id: string, text: string) => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  });
  const source = (title: string, blocks: unknown[], icon: unknown = null) => ({
    title,
    icon,
    cover: null,
    description: "",
    blocks,
  });

  it("renders the version as is when not highlighting", () => {
    const view = buildView(source("Plan", [para("a", "One")]), null, true);
    expect(view.highlighted).toBe(false);
    expect(view.changes).toBeNull();
    expect(view.title).toEqual([{ text: "Plan" }]);
    expect(changeSummary(view)).toBe("");
  });

  it("marks block and page changes against the previous version", () => {
    const view = buildView(
      source("Roadmap", [para("a", "One"), para("c", "Three")], { type: "emoji", emoji: "🚀" }),
      source("Plan", [para("a", "One"), para("b", "Two")]),
      true,
    );
    expect(view.highlighted).toBe(true);
    expect(view.changes).toEqual({ b: "removed", c: "added" });
    expect(view.blocks.map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(view.iconChanged).toBe(true);
    expect(view.title).toEqual([
      { text: "Plan", mark: "del" },
      { text: "Roadmap", mark: "ins" },
    ]);
    expect(changeSummary(view)).toBe("1 block added, 1 block removed · title, icon changed");
  });

  it("says so when nothing changed", () => {
    const blocks = [para("a", "Same")];
    const view = buildView(source("T", blocks), source("T", structuredClone(blocks)), true);
    expect(changeSummary(view)).toBe("No changes from the previous version");
  });
});
