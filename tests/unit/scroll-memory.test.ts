import {
  canReach,
  clampScroll,
  hashTakesOver,
  parseScrollMemory,
  rememberScroll,
  serializeScrollMemory,
} from "@/ui/app/scroll-memory";
import { describe, expect, it } from "vitest";

describe("scroll memory", () => {
  it("round-trips through sessionStorage text and ignores junk", () => {
    const memory = new Map([
      ["/a", 120],
      ["/b?v=2", 900],
    ]);
    expect(parseScrollMemory(serializeScrollMemory(memory))).toEqual(memory);
    expect(parseScrollMemory(null).size).toBe(0);
    expect(parseScrollMemory("{not json").size).toBe(0);
    expect(parseScrollMemory('{"a":1}').size).toBe(0);
    expect([
      ...parseScrollMemory('[["/a", 10], ["/b", "x"], [3, 4], ["/c", -5], ["/d", 12.6]]'),
    ]).toEqual([
      ["/a", 10],
      ["/d", 13],
    ]);
  });

  it("keeps the newest positions and forgets a path scrolled back to the top", () => {
    const memory = new Map<string, number>();
    rememberScroll(memory, "/a", 100, 2);
    rememberScroll(memory, "/b", 200, 2);
    rememberScroll(memory, "/a", 150, 2);
    rememberScroll(memory, "/c", 300, 2);
    expect([...memory]).toEqual([
      ["/a", 150],
      ["/c", 300],
    ]);
    rememberScroll(memory, "/c", 0, 2);
    expect(memory.has("/c")).toBe(false);
  });

  it("serializes only the newest entries", () => {
    const memory = new Map([
      ["/a", 1],
      ["/b", 2],
      ["/c", 3],
    ]);
    expect(JSON.parse(serializeScrollMemory(memory, 2))).toEqual([
      ["/b", 2],
      ["/c", 3],
    ]);
  });

  it("lets block and comment links win", () => {
    expect(hashTakesOver("#block-abc")).toBe(true);
    expect(hashTakesOver("#comment-abc")).toBe(true);
    expect(hashTakesOver("")).toBe(false);
    expect(hashTakesOver("#heading")).toBe(false);
  });

  it("clamps to what the page can scroll today", () => {
    expect(clampScroll(900, 2000, 800)).toBe(900);
    expect(clampScroll(1500, 2000, 800)).toBe(1200);
    expect(clampScroll(400, 500, 800)).toBe(0);
    expect(canReach(1200, 2000, 800)).toBe(true);
    expect(canReach(1201, 2000, 800)).toBe(false);
  });
});
