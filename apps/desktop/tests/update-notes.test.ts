import { describe, expect, it } from "vitest";
import {
  isNewer,
  isVersion,
  notesFrom,
  releaseNotesFrom,
  releasePageUrl,
} from "../src/main/update-mode";

describe("isNewer", () => {
  it("compares major, minor and patch numerically", () => {
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.2.1", "0.2.0")).toBe(true);
    expect(isNewer("0.2.0", "0.2.0")).toBe(false);
    expect(isNewer("0.1.0", "0.2.0")).toBe(false);
  });

  it("ranks a release above its prerelease, and tolerates a leading v", () => {
    expect(isNewer("1.0.0", "1.0.0-beta.2")).toBe(true);
    expect(isNewer("1.0.0-beta.2", "1.0.0")).toBe(false);
    expect(isNewer("1.0.0-rc.1", "1.0.0-beta.2")).toBe(true);
    expect(isNewer("v1.2.0", "1.1.9")).toBe(true);
  });

  it("is never newer when either side doesn't parse", () => {
    expect(isNewer("garbage", "0.1.0")).toBe(false);
    expect(isNewer("1.0.0", "")).toBe(false);
  });
});

describe("isVersion and releasePageUrl", () => {
  it("builds the desktop release page for a plain version only", () => {
    expect(isVersion("0.3.1")).toBe(true);
    expect(releasePageUrl("0.3.1")).toBe(
      "https://github.com/Zippybonzo/Easel/releases/tag/desktop-v0.3.1",
    );
    expect(releasePageUrl("0.3.1/../../x")).toBeNull();
    expect(releasePageUrl("https://evil.example")).toBeNull();
  });
});

describe("notesFrom", () => {
  it("takes the list items and drops headings", () => {
    const body = [
      "## What's changed",
      "",
      "- Faster tab switching",
      "* Fixed the sidebar divider",
      "1. Sign-in keeps your place",
      "- Dark mode polish",
      "- A fifth item that should be dropped",
    ].join("\n");
    expect(notesFrom(body)).toEqual([
      "Faster tab switching",
      "Fixed the sidebar divider",
      "Sign-in keeps your place",
      "Dark mode polish",
    ]);
  });

  it("strips markdown from each line", () => {
    const body = [
      "- **Bold** change with a [link](https://example.com/a) and `code`",
      "- Image ![shot](https://example.com/x.png) and an autolink <https://example.com/y>",
      "- [ ] A checkbox item",
      "- Some *emphasis* here",
    ].join("\n");
    expect(notesFrom(body)).toEqual([
      "Bold change with a link and code",
      "Image and an autolink",
      "A checkbox item",
      "Some emphasis here",
    ]);
  });

  it("falls back to the first plain lines when there are no list items", () => {
    const body = "# Title\n\nWe fixed the crash on wake.\n\n---\n\nSmoother scrolling in lists.";
    expect(notesFrom(body)).toEqual([
      "We fixed the crash on wake.",
      "Smoother scrolling in lists.",
    ]);
  });

  it("caps each line near 90 characters at a word boundary, and at most four lines", () => {
    const long = `- ${"word ".repeat(40).trim()}`;
    const lines = notesFrom([long, "- two", "- three", "- four", "- five"].join("\n"));
    expect(lines).toHaveLength(4);
    expect(lines[0]!.endsWith("…")).toBe(true);
    expect(lines[0]!.length).toBeLessThanOrEqual(90);
    expect(lines[0]).toMatch(/word…$/);
  });

  it("ignores HTML comments, the full changelog link and empty bodies", () => {
    expect(notesFrom("")).toEqual([]);
    expect(notesFrom("<!-- generated -->\n\n**Full Changelog**: https://x/y")).toEqual([]);
    expect(notesFrom("- Real note\n<!-- hidden -->")).toEqual(["Real note"]);
  });
});

describe("releaseNotesFrom", () => {
  const release = { tag_name: "desktop-v0.4.0", body: "- Faster\n- Smaller" };

  it("reads the notes of the release for this version", () => {
    expect(releaseNotesFrom(release, "0.4.0")).toEqual(["Faster", "Smaller"]);
    expect(releaseNotesFrom({ tag_name: "v0.4.0", body: "- A" }, "0.4.0")).toEqual(["A"]);
  });

  it("gives nothing for another release or a bad shape", () => {
    expect(releaseNotesFrom(release, "0.5.0")).toEqual([]);
    expect(releaseNotesFrom(null, "0.4.0")).toEqual([]);
    expect(releaseNotesFrom({ tag_name: "desktop-v0.4.0" }, "0.4.0")).toEqual([]);
  });
});
