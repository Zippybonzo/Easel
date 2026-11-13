import { isTypingKey } from "@/ui/app/use-locked-nudge";
import { describe, expect, it } from "vitest";

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe("isTypingKey", () => {
  it("is true for characters", () => {
    expect(isTypingKey(key("a"))).toBe(true);
    expect(isTypingKey(key("7"))).toBe(true);
  });
  it("ignores shortcuts, navigation and space", () => {
    expect(isTypingKey(key("a", { metaKey: true }))).toBe(false);
    expect(isTypingKey(key("ArrowDown"))).toBe(false);
    expect(isTypingKey(key("Escape"))).toBe(false);
    expect(isTypingKey(key(" "))).toBe(false);
  });
});
