import { type MenuEntry, type MenuInput, tidyEntries } from "@/lib/menu-entries";
import { describe, expect, it } from "vitest";

const item = (label: string, extra: Partial<MenuEntry> = {}): MenuEntry =>
  ({ type: "item", label, onSelect: () => {}, ...extra }) as MenuEntry;
const sep: MenuEntry = { type: "separator" };

const labels = (entries: MenuEntry[]) =>
  entries.map((e) => (e.type === "separator" ? "-" : "label" in e ? String(e.label) : e.type));

describe("tidyEntries", () => {
  it("drops conditional holes", () => {
    const entries: MenuInput[] = [item("a"), false, null, undefined, item("b")];
    expect(labels(tidyEntries(entries))).toEqual(["a", "b"]);
  });

  it("never starts or ends with a separator", () => {
    expect(labels(tidyEntries([sep, item("a"), sep]))).toEqual(["a"]);
    expect(labels(tidyEntries([sep, sep]))).toEqual([]);
  });

  it("collapses runs of separators left by hidden groups", () => {
    const hidden = false as const;
    expect(labels(tidyEntries([item("a"), sep, hidden, sep, item("b")]))).toEqual(["a", "-", "b"]);
    expect(labels(tidyEntries([item("a"), sep, sep, sep, item("b")]))).toEqual(["a", "-", "b"]);
  });

  it("keeps a separator between two groups that both survive", () => {
    expect(labels(tidyEntries([item("a"), sep, item("b"), item("c")]))).toEqual([
      "a",
      "-",
      "b",
      "c",
    ]);
  });

  it("drops a heading with nothing under it", () => {
    const heading: MenuEntry = { type: "label", label: "Group" };
    expect(labels(tidyEntries([item("a"), sep, heading, sep, item("b")]))).toEqual(["a", "-", "b"]);
    expect(labels(tidyEntries([item("a"), sep, heading]))).toEqual(["a"]);
    expect(labels(tidyEntries([heading, heading, item("a")]))).toEqual(["Group", "a"]);
  });

  it("keeps a heading that has items", () => {
    const heading: MenuEntry = { type: "label", label: "Group" };
    expect(labels(tidyEntries([heading, item("a")]))).toEqual(["Group", "a"]);
  });

  it("drops submenus with nothing to show and tidies the ones it keeps", () => {
    const empty: MenuEntry = { type: "sub", label: "Empty", entries: [false, sep] };
    const full: MenuEntry = { type: "sub", label: "Full", entries: [sep, item("x"), sep] };
    const result = tidyEntries([empty, full]);
    expect(labels(result)).toEqual(["Full"]);
    const kept = result[0]!;
    expect(kept.type === "sub" && labels(kept.entries as MenuEntry[])).toEqual(["x"]);
  });

  it("drops a radio group without options", () => {
    const radios: MenuEntry = { type: "radios", value: "", onChange: () => {}, options: [] };
    expect(tidyEntries([radios])).toEqual([]);
  });

  it("does not mutate its input", () => {
    const input: MenuInput[] = [sep, item("a"), sep];
    tidyEntries(input);
    expect(input).toHaveLength(3);
  });
});
