import { AVATAR_MAX_BYTES, OWN_AVATAR, checkAvatar } from "@/server/auth/avatar";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => import("./support/next-headers"));

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const webp = new Uint8Array([
  ...new TextEncoder().encode("RIFF"),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode("WEBP"),
  0,
]);

describe("profile pictures", () => {
  it("takes PNG, JPEG and WebP whose bytes match what they say", () => {
    expect(checkAvatar(png, "image/png")).toBe("image/png");
    expect(checkAvatar(jpeg, "image/jpeg; charset=binary")).toBe("image/jpeg");
    expect(checkAvatar(webp, "IMAGE/WEBP")).toBe("image/webp");
  });

  it("refuses anything else, or a mismatch", () => {
    expect(() => checkAvatar(png, "image/jpeg")).toThrow();
    expect(() => checkAvatar(new TextEncoder().encode("<svg/>"), "image/svg+xml")).toThrow();
    expect(() => checkAvatar(new Uint8Array(), "image/png")).toThrow();
    expect(() => checkAvatar(png, null)).toThrow();
    const big = new Uint8Array(AVATAR_MAX_BYTES + 1);
    big.set(png);
    expect(() => checkAvatar(big, "image/png")).toThrow();
  });

  it("knows its own URLs and nobody else's", () => {
    expect(
      OWN_AVATAR.test("/api/avatars/01M8Y72F34M3NZ3NBK9QMPY60P/0123456789abcdef01234567"),
    ).toBe(true);
    expect(OWN_AVATAR.test("https://cdn.discordapp.com/avatars/1/2.png")).toBe(false);
    expect(OWN_AVATAR.test("/api/avatars/../x/0123456789abcdef")).toBe(false);
  });
});
