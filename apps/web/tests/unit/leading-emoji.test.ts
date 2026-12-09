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

  it("leaves a copyright sign as text", () => {
    expect(leadingEmoji("© 2026 Board report")).toBeNull();
  });

  it("leaves a trademark sign as text", () => {
    expect(leadingEmoji("™ Brand")).toBeNull();
  });

  it("leaves a text-style check mark as text", () => {
    expect(leadingEmoji("✔ Done")).toBeNull();
  });

  it("takes a check mark that is made an emoji with a variation selector", () => {
    expect(leadingEmoji("✔️ Done")).toEqual({ emoji: "✔️", rest: "Done" });
  });

  it("takes a text-default symbol with a skin tone", () => {
    expect(leadingEmoji("☝🏽 Point")).toEqual({ emoji: "☝🏽", rest: "Point" });
  });

  it("keeps a flag-like ZWJ sequence that starts with a text-default symbol", () => {
    expect(leadingEmoji("🏳️‍🌈 Pride")).toEqual({ emoji: "🏳️‍🌈", rest: "Pride" });
  });

  it("leaves a lone regional indicator and a bare skin tone as text", () => {
    expect(leadingEmoji("🇳 Trip")).toBeNull();
    expect(leadingEmoji("🏽 Tone")).toBeNull();
  });
});
