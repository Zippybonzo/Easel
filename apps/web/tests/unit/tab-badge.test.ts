import { badgedTitle } from "@/ui/app/tab-badge";
import { describe, expect, it } from "vitest";

describe("badgedTitle", () => {
  it("prefixes the count", () => expect(badgedTitle("Home · Easel", 3)).toBe("(3) Home · Easel"));
  it("never stacks prefixes", () => expect(badgedTitle("(3) Home", 4)).toBe("(4) Home"));
  it("strips the prefix at zero", () => expect(badgedTitle("(3) Home", 0)).toBe("Home"));
  it("caps large counts", () => expect(badgedTitle("Home", 250)).toBe("(99+) Home"));
});
