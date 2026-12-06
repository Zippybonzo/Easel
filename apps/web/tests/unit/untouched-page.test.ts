import {
  DISCARD_WINDOW_MS,
  type UntouchedFacts,
  mightBeUntouched,
  untouchedVerdict,
} from "@/lib/untouched-page";
import { describe, expect, it } from "vitest";

const NOW = Date.parse("2026-06-01T12:00:00.000Z");

const fresh = (over: Partial<UntouchedFacts> = {}): UntouchedFacts => ({
  kind: "page",
  parentType: "workspace_private",
  databaseId: null,
  title: "",
  description: "",
  hasIcon: false,
  hasCover: false,
  locked: false,
  archived: false,
  isTemplate: false,
  createdBy: "me",
  createdAt: new Date(NOW - 60_000).toISOString(),
  bodyBlank: true,
  hasChildren: false,
  hasComments: false,
  openedByOthers: false,
  favorited: false,
  shared: false,
  published: false,
  hasAccessRequests: false,
  hasHistory: false,
  hasVersions: false,
  hasFiles: false,
  linkedFrom: false,
  hasBlockRefs: false,
  referenced: false,
  ...over,
});

describe("untouchedVerdict", () => {
  it("discards a page its creator made a minute ago and never used", () => {
    expect(untouchedVerdict(fresh(), "me", NOW)).toEqual({ ok: true });
  });

  it("also in a teamspace or inside another page", () => {
    expect(untouchedVerdict(fresh({ parentType: "teamspace" }), "me", NOW).ok).toBe(true);
    expect(untouchedVerdict(fresh({ parentType: "page" }), "me", NOW).ok).toBe(true);
  });

  it.each<[string, Partial<UntouchedFacts>, string]>([
    ["a database", { kind: "database" }, "not-a-page"],
    ["a base", { kind: "base" }, "not-a-page"],
    ["a database row", { parentType: "database" }, "database-row"],
    ["a row by database id", { databaseId: "db1" }, "database-row"],
    ["a template", { isTemplate: true }, "template"],
    ["already in Trash", { archived: true }, "archived"],
    ["made by someone else", { createdBy: "you" }, "not-creator"],
    ["with no known creator", { createdBy: null }, "not-creator"],
    [
      "older than the window",
      { createdAt: new Date(NOW - DISCARD_WINDOW_MS - 1).toISOString() },
      "too-old",
    ],
    ["with no creation time", { createdAt: null }, "too-old"],
    ["with an unreadable creation time", { createdAt: "yesterday" }, "too-old"],
    ["created in the future", { createdAt: new Date(NOW + 5 * 60_000).toISOString() }, "too-old"],
    ["with a title", { title: "Groceries" }, "title"],
    ["with a one-character title", { title: "x" }, "title"],
    ["with a description", { description: "for later" }, "description"],
    ["with an icon", { hasIcon: true }, "icon"],
    ["with a cover", { hasCover: true }, "cover"],
    ["locked", { locked: true }, "locked"],
    ["with a body", { bodyBlank: false }, "body"],
    ["with a sub-page", { hasChildren: true }, "children"],
    ["with a comment", { hasComments: true }, "comments"],
    ["opened by someone else", { openedByOthers: true }, "opened-by-others"],
    ["in someone's favorites", { favorited: true }, "favorited"],
    ["shared", { shared: true }, "shared"],
    ["published", { published: true }, "published"],
    ["with an access request", { hasAccessRequests: true }, "access-requests"],
    ["renamed and cleared again", { hasHistory: true }, "history"],
    ["with a saved version", { hasVersions: true }, "versions"],
    ["with a file that was attached", { hasFiles: true }, "files"],
    ["linked from another page", { linkedFrom: true }, "linked"],
    ["whose body points at something", { hasBlockRefs: true }, "body"],
    ["in a relation or with a reminder", { referenced: true }, "referenced"],
  ])("keeps a page %s", (_name, over, reason) => {
    expect(untouchedVerdict(fresh(over), "me", NOW)).toEqual({ ok: false, reason });
  });

  it("treats a title of only spaces or invisible marks as no title", () => {
    expect(untouchedVerdict(fresh({ title: "   " }), "me", NOW).ok).toBe(true);
    expect(untouchedVerdict(fresh({ title: "​" }), "me", NOW).ok).toBe(true);
    expect(untouchedVerdict(fresh({ description: " \n " }), "me", NOW).ok).toBe(true);
  });

  it("is right at the edge of the window", () => {
    const edge = new Date(NOW - DISCARD_WINDOW_MS).toISOString();
    expect(untouchedVerdict(fresh({ createdAt: edge }), "me", NOW).ok).toBe(true);
  });
});

describe("mightBeUntouched", () => {
  it("is the cheap first look for the page route", () => {
    expect(mightBeUntouched(fresh(), "me", NOW)).toBe(true);
    expect(mightBeUntouched(fresh({ title: "x" }), "me", NOW)).toBe(false);
    expect(mightBeUntouched(fresh(), "you", NOW)).toBe(false);
    expect(mightBeUntouched(fresh(), null, NOW)).toBe(false);
  });
});
