import {
  deleteRows,
  duplicateRows,
  menuTargets,
  rowActionMessage,
  rowCountLabel,
  wantsNativeMenu,
} from "@/database/ui/row-operations";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("menuTargets", () => {
  it("acts on the whole selection when the row is part of a multi-row selection", () => {
    expect(menuTargets("b", ["a", "b", "c"])).toEqual(["a", "b", "c"]);
  });

  it("acts on the one row when it is outside the selection", () => {
    expect(menuTargets("z", ["a", "b"])).toEqual(["z"]);
  });

  it("acts on the one row when it is the only one selected or nothing is", () => {
    expect(menuTargets("a", ["a"])).toEqual(["a"]);
    expect(menuTargets("a", [])).toEqual(["a"]);
    expect(menuTargets("a")).toEqual(["a"]);
    expect(menuTargets("a", null)).toEqual(["a"]);
  });

  it("ignores duplicates in the selection", () => {
    expect(menuTargets("a", ["a", "a"])).toEqual(["a"]);
    expect(menuTargets("a", ["a", "b", "b"])).toEqual(["a", "b"]);
  });
});

describe("wantsNativeMenu", () => {
  const closest = (matches: boolean) => ({
    closest: vi.fn((_selector: string) => (matches ? {} : null)),
  });

  it("keeps the browser menu for text entry, links and editable text", () => {
    expect(wantsNativeMenu(closest(true))).toBe(true);
    expect(wantsNativeMenu({ isContentEditable: true })).toBe(true);
  });

  it("uses the row menu everywhere else", () => {
    expect(wantsNativeMenu(closest(false))).toBe(false);
    expect(wantsNativeMenu({ isContentEditable: false, closest: () => null })).toBe(false);
    expect(wantsNativeMenu({})).toBe(false);
    expect(wantsNativeMenu(null)).toBe(false);
    expect(wantsNativeMenu(undefined)).toBe(false);
  });

  it("does not treat checkboxes and buttons as text entry", () => {
    const probe = closest(false);
    wantsNativeMenu(probe);
    const selector = probe.closest.mock.calls[0]![0];
    expect(selector).toContain("textarea");
    expect(selector).toContain("a[href]");
    expect(selector).toContain("input:not(");
    for (const type of ["checkbox", "radio", "button", "submit"])
      expect(selector).toContain(`[type=${type}]`);
    // a [contenteditable] selector would match the editor that hosts an embedded database
    expect(selector).not.toContain("contenteditable");
  });
});

describe("row operations", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("words the counts and outcomes the way the bulk action bar does", () => {
    expect(rowCountLabel(1)).toBe("1 row");
    expect(rowCountLabel(3)).toBe("3 rows");
    expect(rowActionMessage("duplicate", 1)).toBe("Duplicated 1 row");
    expect(rowActionMessage("duplicate", 2)).toBe("Duplicated 2 rows");
    expect(rowActionMessage("delete", 1)).toBe("Moved 1 row to Trash");
    expect(rowActionMessage("delete", 4)).toBe("Moved 4 rows to Trash");
  });

  it("posts to the bulk endpoints", async () => {
    const fetch = vi.fn(async (_url: string, _init?: { body?: unknown }) => {
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    await duplicateRows("db1", ["a", "b"]);
    await deleteRows("db1", ["c"]);
    const sent = fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))]);
    expect(sent).toEqual([
      ["/api/databases/db1/duplicate-rows", { pageIds: ["a", "b"] }],
      ["/api/databases/db1/delete-rows", { pageIds: ["c"] }],
    ]);
  });
});
