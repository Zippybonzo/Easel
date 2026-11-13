import { patchBlockedByLock } from "@/lib/page-lock";
import { describe, expect, it } from "vitest";

describe("patchBlockedByLock", () => {
  it("lets an unlocked page change", () => {
    expect(patchBlockedByLock(0, { title: "x" })).toBe(false);
  });
  it("blocks look and title changes on a locked page", () => {
    expect(patchBlockedByLock(1, { title: "x" })).toBe(true);
    expect(patchBlockedByLock(true, { icon: null, cover: null })).toBe(true);
    expect(patchBlockedByLock(1, { style: null })).toBe(true);
  });
  it("always allows locking and unlocking", () => {
    expect(patchBlockedByLock(1, { locked: false })).toBe(false);
    expect(patchBlockedByLock(1, { locked: false, title: "x" })).toBe(false);
    expect(patchBlockedByLock(1, { locked: true })).toBe(false);
  });
  it("ignores undefined fields", () => {
    expect(patchBlockedByLock(1, { title: undefined })).toBe(false);
  });
});
