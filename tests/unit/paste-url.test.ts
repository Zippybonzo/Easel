import { isImageUrl, pageToMention } from "@/editor/paste-url";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://easel.example.com";
const PAGE = "01M7A50SHCJT8PY3W6KW6NJB5S";
const VIEW = "01M7A50SHCVPKAFYXRNF3YF422";

describe("pageToMention", () => {
  it("mentions a plain link to one of the workspace's pages", () => {
    expect(pageToMention(`${ORIGIN}/${PAGE}`, ORIGIN)).toBe(PAGE);
    expect(pageToMention(`${ORIGIN}/w/easel/${PAGE}`, ORIGIN)).toBe(PAGE);
    expect(pageToMention(`  ${ORIGIN}/${PAGE}/  `, ORIGIN)).toBe(PAGE);
  });

  it("keeps the URL for database views, blocks and other anchors", () => {
    expect(pageToMention(`${ORIGIN}/w/easel/${PAGE}/v/${VIEW}`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/${PAGE}/v/${VIEW}`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/${PAGE}?v=${VIEW}`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/${PAGE}#block-abc`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/${PAGE}#comment-abc`, ORIGIN)).toBeNull();
  });

  it("leaves other sites and other app paths alone", () => {
    expect(pageToMention(`https://elsewhere.example.com/${PAGE}`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/settings`, ORIGIN)).toBeNull();
    expect(pageToMention(`${ORIGIN}/bases/${PAGE}`, ORIGIN)).toBeNull();
    expect(pageToMention("not a url", ORIGIN)).toBeNull();
  });
});

describe("isImageUrl", () => {
  it("recognises links straight to image files", () => {
    for (const url of [
      "https://cdn.example.com/photo.png",
      "https://cdn.example.com/a/b/photo.JPG",
      "https://cdn.example.com/photo.jpeg?w=800",
      "https://cdn.example.com/anim.gif#x",
      "https://cdn.example.com/photo.webp",
    ])
      expect(isImageUrl(url), url).toBe(true);
  });

  it("ignores pages, other files and insecure hosts the page couldn't show", () => {
    expect(isImageUrl("https://example.com/gallery")).toBe(false);
    expect(isImageUrl("https://example.com/photo.png.html")).toBe(false);
    expect(isImageUrl("https://example.com/report.pdf")).toBe(false);
    expect(isImageUrl("http://example.com/photo.png")).toBe(false);
    expect(isImageUrl("http://localhost:3000/photo.png", "http://localhost:3000")).toBe(true);
  });
});
