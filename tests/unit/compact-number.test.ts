import { compactNumber } from "@/lib/compact-number";
import { describe, expect, it } from "vitest";

describe("compact numbers", () => {
  it("uses fixed suffixes whatever the runtime's locale data says", () => {
    expect(compactNumber(2_400_000)).toBe("2.4M");
    expect(compactNumber(12_500)).toBe("12.5K");
    expect(compactNumber(3_000_000_000)).toBe("3B");
    expect(compactNumber(-1_250_000)).toBe("-1.3M");
    expect(compactNumber(950)).toBe("950");
  });

  it("moves up a unit when rounding reaches a thousand", () => {
    expect(compactNumber(999_950)).toBe("1M");
    expect(compactNumber(999_940)).toBe("999.9K");
  });
});
