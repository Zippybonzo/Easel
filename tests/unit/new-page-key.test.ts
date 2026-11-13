import { isNewPageKey } from "@/ui/app/new-page-key";
import { describe, expect, it } from "vitest";

const key = (init: Partial<KeyboardEvent>) =>
  ({
    key: "n",
    code: "KeyN",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  }) as KeyboardEvent;

describe("new page shortcut", () => {
  it("is ⌘⇧N on a Mac", () => {
    expect(isNewPageKey(key({ metaKey: true, shiftKey: true, key: "N" }), true)).toBe(true);
    expect(isNewPageKey(key({ ctrlKey: true, shiftKey: true, key: "N" }), true)).toBe(false);
    expect(isNewPageKey(key({ metaKey: true, key: "n" }), true)).toBe(false);
  });

  it("is Alt+Shift+N elsewhere, whatever the letter reads as", () => {
    expect(isNewPageKey(key({ altKey: true, shiftKey: true, key: "Ñ" }), false)).toBe(true);
    expect(isNewPageKey(key({ altKey: true, key: "n" }), false)).toBe(false);
    expect(isNewPageKey(key({ altKey: true, ctrlKey: true, shiftKey: true }), false)).toBe(false);
  });

  it("still takes Ctrl+Shift+N where a browser passes it on", () => {
    expect(isNewPageKey(key({ ctrlKey: true, shiftKey: true, key: "N" }), false)).toBe(true);
    expect(isNewPageKey(key({ ctrlKey: true, key: "n" }), false)).toBe(false);
  });
});
