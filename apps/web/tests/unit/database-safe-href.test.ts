import { safeHref } from "@/database/ui/cells";
import { describe, expect, it } from "vitest";

describe("safeHref for link cells", () => {
  it("never makes a javascript: or data: value a link", () => {
    expect(safeHref("javascript:alert(1)", "url")).toBeNull();
    expect(safeHref("JAVASCRIPT:alert(1)", "url")).toBeNull();
    expect(safeHref("javascript://%0aalert(1)", "url")).toBeNull();
    expect(safeHref("data:text/html,<script>alert(1)</script>", "url")).toBeNull();
  });

  it("gives a bare host https", () => {
    expect(safeHref("example.com", "url")).toMatch(/^https:\/\/example\.com\/?$/);
    expect(safeHref("example.com:8080", "url")).toMatch(/^https:\/\/example\.com:8080\/?$/);
  });

  it("keeps http and https links", () => {
    expect(safeHref("https://x.y", "url")).toMatch(/^https:\/\/x\.y\/?$/);
    expect(safeHref("http://x.y/path?q=1", "url")).toBe("http://x.y/path?q=1");
  });

  it("refuses mailto: as a link, and links with credentials", () => {
    expect(safeHref("mailto:a@b.c", "url")).toBeNull();
    expect(safeHref("https://user:pass@x.y", "url")).toBeNull();
    expect(safeHref("ftp://x.y", "url")).toBeNull();
  });

  it("builds mailto: for email and tel: for phone", () => {
    expect(safeHref("a@b.c", "email")).toBe("mailto:a@b.c");
    expect(safeHref("a@b.c d", "email")).toBeNull();
    expect(safeHref("+1 (555) 010-2000", "phone")).toBe("tel:+15550102000");
    expect(safeHref("call me", "phone")).toBeNull();
  });

  it("returns null for empty text", () => {
    expect(safeHref("   ", "url")).toBeNull();
  });
});
