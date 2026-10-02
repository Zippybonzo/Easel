import { describe, expect, it } from "vitest";

describe("filter chip labels", () => {
  it("names people instead of showing raw ids", async () => {
    const { formatOperand } = await import("@/database/filter-labels");
    const members = [{ id: "u1", name: "Ada" }];
    expect(formatOperand({ type: "person" }, "@me", members)).toBe("Me");
    expect(formatOperand({ type: "created_by" }, "u1", members)).toBe("Ada");
    expect(formatOperand({ type: "person" }, "gone", members)).toBe("Someone");
    expect(formatOperand({ type: "status", options: [{ id: "o1", name: "Done" }] }, "o1")).toBe(
      "Done",
    );
    expect(formatOperand({ type: "text" }, "draft")).toBe("draft");
  });
});
