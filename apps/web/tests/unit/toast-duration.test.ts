import { toastDuration } from "@/ui/toast";
import { describe, expect, it } from "vitest";

describe("toastDuration", () => {
  it("lets a short confirmation go quickly", () => {
    expect(toastDuration({ message: "Link copied" })).toBe(2500);
    expect(toastDuration({ message: "Saved", tone: "success" })).toBe(2500);
  });

  it("keeps errors and warnings longer, and gives long messages reading time", () => {
    expect(toastDuration({ message: "Couldn’t save", tone: "error" })).toBe(5500);
    expect(toastDuration({ message: "Careful", tone: "warning" })).toBe(4500);
    const long = "x".repeat(140);
    expect(toastDuration({ message: long })).toBe(2500 + 4000);
    expect(toastDuration({ message: long })).toBeGreaterThan(toastDuration({ message: "short" }));
  });

  it("holds a toast with a button long enough to reach it, Undo longest", () => {
    const action = { label: "Open", onClick: () => {} };
    expect(toastDuration({ message: "New thing", action })).toBe(7000);
    expect(toastDuration({ message: "Deleted", action: { ...action, label: "Undo" } })).toBe(8000);
  });

  it("every toast ends: nothing waits forever", () => {
    for (const tone of ["default", "success", "error", "warning"] as const)
      expect(Number.isFinite(toastDuration({ message: "x".repeat(500), tone }))).toBe(true);
    expect(toastDuration({ message: "x", duration: 1234 })).toBe(1234);
  });
});
