import { defaultSidebarPrefs, normalizeSidebarPrefs, validStartPage } from "@/lib/sidebar-prefs";
import { isFreshLoad, startPath } from "@/lib/start-page";
import { sidebarPrefsFor } from "@/server/db/queries/sidebar-prefs";
import { describe, expect, it } from "vitest";

const WS_A = "01HZZZZZZZZZZZZZZZZZZZZZZA";
const WS_B = "01HZZZZZZZZZZZZZZZZZZZZZZB";
const PAGE = "01HZZZZZZZZZZZZZZZZZZZZZZZ";

describe("sidebarPrefsFor", () => {
  it("keeps a layout per workspace", () => {
    const a = { ...defaultSidebarPrefs(), density: "compact" as const, updatedAt: 5 };
    const stored = { sidebarByWorkspace: { [WS_A]: a } };
    expect(sidebarPrefsFor(stored, WS_A).density).toBe("compact");
    expect(sidebarPrefsFor(stored, WS_B).density).toBe("comfortable");
  });
  it("starts a workspace from the layout saved before layouts were per workspace", () => {
    const old = { ...defaultSidebarPrefs(), density: "compact" as const };
    expect(sidebarPrefsFor({ sidebar: old }, WS_B).density).toBe("compact");
    const stored = {
      sidebar: old,
      sidebarByWorkspace: { [WS_A]: { ...old, density: "comfortable" } },
    };
    expect(sidebarPrefsFor(stored, WS_A).density).toBe("comfortable");
    expect(sidebarPrefsFor(stored, WS_B).density).toBe("compact");
  });
  it("copes with nothing stored", () => {
    expect(sidebarPrefsFor(null, WS_A)).toEqual(normalizeSidebarPrefs(undefined));
  });
});

describe("start page", () => {
  it("accepts known values and falls back to Home", () => {
    for (const ok of ["home", "last", "chat", "calendar", `page:${PAGE}`])
      expect(validStartPage(ok)).toBe(ok);
    for (const bad of ["", "nope", "page:short", 3, null]) expect(validStartPage(bad)).toBe("home");
    expect(normalizeSidebarPrefs({ startPage: "inbox" }).startPage).toBe("inbox");
  });
  it("maps to a path", () => {
    expect(startPath({ slug: "s", startPage: "home" })).toBeNull();
    expect(startPath({ slug: "s", startPage: "chat" })).toBe("/w/s/ai");
    expect(startPath({ slug: "s", startPage: "inbox" })).toBe("/w/s/inbox");
    expect(startPath({ slug: "s", startPage: "last", lastPageId: PAGE })).toBe(`/${PAGE}`);
    expect(startPath({ slug: "s", startPage: "last" })).toBeNull();
    expect(startPath({ slug: "s", startPage: `page:${PAGE}`, pageOk: true })).toBe(`/${PAGE}`);
    expect(startPath({ slug: "s", startPage: `page:${PAGE}`, pageOk: false })).toBeNull();
  });
});

describe("isFreshLoad", () => {
  const req = (headers: Record<string, string>, host = "app.test") =>
    isFreshLoad((name) => headers[name] ?? null, host);
  it("is true for a typed address or a redirect from /", () => {
    expect(req({ "sec-fetch-dest": "document" })).toBe(true);
    expect(req({ "sec-fetch-dest": "document", referer: "https://elsewhere.test/x" })).toBe(true);
  });
  it("is false when moving around inside the app", () => {
    expect(req({})).toBe(false);
    expect(req({ "sec-fetch-dest": "empty", rsc: "1" })).toBe(false);
    expect(req({ "sec-fetch-dest": "document", rsc: "1" })).toBe(false);
    expect(req({ "sec-fetch-dest": "document", referer: "https://app.test/w/s/inbox" })).toBe(
      false,
    );
  });
});

describe("foot rows", () => {
  it("default to the ⋯ menu, keep only known ids, and remember what moved out", () => {
    expect(defaultSidebarPrefs().footMenu).toEqual(["updates", "templates", "trash", "settings"]);
    expect(normalizeSidebarPrefs({}).footMenu).toEqual([
      "updates",
      "templates",
      "trash",
      "settings",
    ]);
    expect(normalizeSidebarPrefs({ footMenu: ["trash", "home", "trash"] }).footMenu).toEqual([
      "trash",
    ]);
    expect(normalizeSidebarPrefs({ footMenu: [] }).footMenu).toEqual([]);
  });
});
