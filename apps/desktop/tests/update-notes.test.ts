import { feedNotesFor, notesFrom } from "@easel/desktop-bridge/releases";
import { describe, expect, it } from "vitest";
import {
  RELEASE_SERVER,
  downloadPageUrl,
  feedUrl,
  isNewer,
  isVersion,
  releasePageUrl,
  releaseServer,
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
  it("points at the download page's notes for a plain version only", () => {
    expect(isVersion("0.3.1")).toBe(true);
    expect(releasePageUrl(RELEASE_SERVER, "0.3.1")).toBe(
      "https://easel.zippee.me/download#whats-new",
    );
    expect(releasePageUrl(RELEASE_SERVER, "0.3.1/../../x")).toBeNull();
    expect(releasePageUrl(RELEASE_SERVER, "https://evil.example")).toBeNull();
  });
});

describe("releaseServer", () => {
  it("is Easel's release server unless EASEL_UPDATE_SERVER names another https origin", () => {
    expect(releaseServer({})).toBe(RELEASE_SERVER);
    expect(releaseServer({ EASEL_UPDATE_SERVER: "https://easel.example.com/some/path" })).toBe(
      "https://easel.example.com",
    );
    expect(releaseServer({ EASEL_UPDATE_SERVER: "http://localhost:3000" })).toBe(
      "http://localhost:3000",
    );
  });

  it("ignores plain http off localhost, other schemes and junk", () => {
    expect(releaseServer({ EASEL_UPDATE_SERVER: "http://easel.example.com" })).toBe(RELEASE_SERVER);
    expect(releaseServer({ EASEL_UPDATE_SERVER: "file:///tmp/feed" })).toBe(RELEASE_SERVER);
    expect(releaseServer({ EASEL_UPDATE_SERVER: "not a url" })).toBe(RELEASE_SERVER);
  });

  it("builds the feed and download page under the server", () => {
    expect(feedUrl(RELEASE_SERVER)).toBe("https://easel.zippee.me/desktop/update");
    expect(downloadPageUrl(RELEASE_SERVER)).toBe("https://easel.zippee.me/download");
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

describe("feedNotesFor", () => {
  const feed = { version: "0.4.0", notes: "- Faster\n- Smaller", downloads: [] };

  it("reads the notes of the release for this version", () => {
    expect(feedNotesFor(feed, "0.4.0")).toEqual(["Faster", "Smaller"]);
    expect(feedNotesFor({ version: "v0.4.0", notes: "- A" }, "0.4.0")).toEqual(["A"]);
  });

  it("drops the author and pull request GitHub's generated notes end each item with", () => {
    const notes = "* Desktop updates by @someone in https://github.com/o/r/pull/31";
    expect(feedNotesFor({ version: "0.4.0", notes }, "0.4.0")).toEqual(["Desktop updates"]);
  });

  it("gives nothing for another release or a bad shape", () => {
    expect(feedNotesFor(feed, "0.5.0")).toEqual([]);
    expect(feedNotesFor(null, "0.4.0")).toEqual([]);
    expect(feedNotesFor({ version: "0.4.0" }, "0.4.0")).toEqual([]);
  });
});
