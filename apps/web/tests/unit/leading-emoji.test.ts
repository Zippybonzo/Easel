import { leadingEmoji } from "@/lib/leading-emoji";
import { describe, expect, it } from "vitest";

describe("leadingEmoji", () => {
  it("splits an emoji and a following word", () => {
    expect(leadingEmoji("🚀 Launch")).toEqual({ emoji: "🚀", rest: "Launch" });
  });

  it("needs a word after the emoji", () => {
    expect(leadingEmoji("🚀")).toBeNull();
    expect(leadingEmoji("🚀 ")).toBeNull();
  });

  it("needs a space between the emoji and the word", () => {
    expect(leadingEmoji("🚀Launch")).toBeNull();
  });

  it("keeps a skin tone with its emoji", () => {
    expect(leadingEmoji("👍🏽 Done")).toEqual({ emoji: "👍🏽", rest: "Done" });
  });

  it("keeps a ZWJ sequence together", () => {
    expect(leadingEmoji("👨‍👩‍👧 Family")).toEqual({ emoji: "👨‍👩‍👧", rest: "Family" });
  });

  it("keeps a variation selector with its emoji", () => {
    expect(leadingEmoji("❤️ Love")).toEqual({ emoji: "❤️", rest: "Love" });
  });

  it("takes a flag as one emoji", () => {
    expect(leadingEmoji("🇳🇿 Trip")).toEqual({ emoji: "🇳🇿", rest: "Trip" });
  });

  it("ignores an emoji that is not at the start", () => {
    expect(leadingEmoji("Hello 🚀")).toBeNull();
    expect(leadingEmoji("Hello 🚀 there")).toBeNull();
  });
});
