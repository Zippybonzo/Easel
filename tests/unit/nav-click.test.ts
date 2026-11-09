import { coverImageUrl } from "@/lib/cover-url";
import { startsSoftNavigation } from "@/lib/nav-click";
import { describe, expect, it } from "vitest";

const current = new URL("https://easel.test/01HZZZZZZZZZZZZZZZZZZZZZZZ?tab=a");
const click = (over: Partial<Parameters<typeof startsSoftNavigation>[0]> = {}) => ({
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: true,
  ...over,
});

describe("startsSoftNavigation", () => {
  it("accepts a router-handled click on a link to another path", () => {
    expect(startsSoftNavigation(click(), { href: "/01HYYYYYYYYYYYYYYYYYYYYYYY" }, current)).toBe(
      true,
    );
    expect(
      startsSoftNavigation(click(), { href: "https://easel.test/w/acme/search" }, current),
    ).toBe(true);
  });

  it("ignores clicks the router did not take over", () => {
    expect(
      startsSoftNavigation(click({ defaultPrevented: false }), { href: "/w/acme" }, current),
    ).toBe(false);
  });

  it("ignores modified and non-primary clicks", () => {
    for (const over of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }])
      expect(startsSoftNavigation(click(over), { href: "/w/acme" }, current)).toBe(false);
  });

  it("ignores new-tab, download, external, same-page and hash links", () => {
    const go = (anchor: Parameters<typeof startsSoftNavigation>[1]) =>
      startsSoftNavigation(click(), anchor, current);
    expect(go({ href: "/w/acme", target: "_blank" })).toBe(false);
    expect(go({ href: "/w/acme", download: true })).toBe(false);
    expect(go({ href: "https://elsewhere.test/w/acme" })).toBe(false);
    expect(go({ href: "/01HZZZZZZZZZZZZZZZZZZZZZZZ?tab=a#section" })).toBe(false);
    expect(go(null)).toBe(false);
  });

  it("treats a query change as navigation", () => {
    expect(
      startsSoftNavigation(click(), { href: "/01HZZZZZZZZZZZZZZZZZZZZZZZ?tab=b" }, current),
    ).toBe(true);
  });
});

describe("coverImageUrl", () => {
  it("returns the painted image for file and external covers only", () => {
    expect(coverImageUrl({ type: "file", fileId: "f1" })).toBe("/api/files/f1?v=large");
    expect(coverImageUrl({ type: "external", url: "https://img.test/a.jpg" })).toBe(
      "https://img.test/a.jpg",
    );
    expect(coverImageUrl({ type: "gradient" })).toBeNull();
    expect(coverImageUrl(null)).toBeNull();
  });
});
