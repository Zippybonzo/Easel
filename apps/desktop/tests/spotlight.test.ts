import { describe, expect, it } from "vitest";
import {
  SPOTLIGHT_ACTIVITY,
  pageFromActivity,
  pageIdFromPath,
  spotlightItem,
} from "../src/main/spotlight-items";

describe("spotlightItem", () => {
  const where = { host: "easel.example.com", workspaceName: "Acme" };

  it("names the page and says where it lives", () => {
    expect(
      spotlightItem(
        {
          pageId: "p1",
          title: "Q4 roadmap",
          kind: "page",
          path: [
            { id: "t", title: "Engineering" },
            { id: "a", title: "Untitled", firstLine: "Plans" },
          ],
        },
        where,
      ),
    ).toEqual({
      id: "easel-page:p1",
      title: "Q4 roadmap",
      description: "Acme › Engineering › Plans",
      keywords: ["Easel", "Acme", "Engineering", "Plans"],
      domain: "easel.example.com",
    });
  });

  it("uses an untitled page's first line, and labels databases", () => {
    const item = spotlightItem(
      { pageId: "d1", title: "Untitled", firstLine: "Bugs", kind: "database" },
      { host: "h", workspaceName: null },
    );
    expect(item?.title).toBe("Bugs");
    expect(item?.description).toBe("Database · h");
  });

  it("skips ids that couldn't be a page", () => {
    expect(spotlightItem({ pageId: "../x", title: "x", kind: "page" }, where)).toBeNull();
  });
});

describe("pageFromActivity", () => {
  it("reads the page Spotlight hands back", () => {
    expect(
      pageFromActivity(SPOTLIGHT_ACTIVITY, {
        kCSSearchableItemActivityIdentifier: "easel-page:p1",
      }),
    ).toBe("p1");
  });
  it("ignores other activities and other apps' items", () => {
    expect(pageFromActivity("NSUserActivityTypeBrowsingWeb", {})).toBeNull();
    expect(
      pageFromActivity(SPOTLIGHT_ACTIVITY, { kCSSearchableItemActivityIdentifier: "other:p1" }),
    ).toBeNull();
    expect(
      pageFromActivity(SPOTLIGHT_ACTIVITY, {
        kCSSearchableItemActivityIdentifier: "easel-page:/etc/passwd",
      }),
    ).toBeNull();
    expect(pageFromActivity(SPOTLIGHT_ACTIVITY, null)).toBeNull();
  });
});

describe("pageIdFromPath", () => {
  it("finds pages and nothing else", () => {
    expect(pageIdFromPath("/abc123")).toBe("abc123");
    expect(pageIdFromPath("/abc123?block=x#y")).toBe("abc123");
    expect(pageIdFromPath("/w/acme/inbox")).toBeNull();
    expect(pageIdFromPath("/")).toBeNull();
  });
});
