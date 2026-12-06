import { pausedNote } from "@/lib/membership-labels";
import {
  decideLegacyRedirect,
  isSettingsPath,
  landingLoginHref,
  legacyScreenTarget,
  parseWorkspacePath,
  rootTarget,
  settingsTabFromPath,
  workspacePath,
} from "@/lib/paths";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser, seedWorkspace, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { ensureWorkspaceAccess } = await import("@app/(workspace)/w/[slug]/access");

describe("workspacePath", () => {
  it("builds workspace urls", () => {
    expect(workspacePath("acme")).toBe("/w/acme");
    expect(workspacePath("acme", "inbox")).toBe("/w/acme/inbox");
    expect(workspacePath("acme", "/settings/members")).toBe("/w/acme/settings/members");
    expect(workspacePath("a b")).toBe("/w/a%20b");
  });

  it("parses them back", () => {
    expect(parseWorkspacePath("/w/acme")).toEqual({ slug: "acme", sub: "" });
    expect(parseWorkspacePath("/w/acme/settings/members/")).toEqual({
      slug: "acme",
      sub: "settings/members",
    });
    expect(parseWorkspacePath("/inbox")).toBeNull();
    expect(settingsTabFromPath("/w/acme/settings")).toBe("account");
    expect(settingsTabFromPath("/w/acme/settings/members")).toBe("members");
    expect(settingsTabFromPath("/w/acme/inbox")).toBeNull();
    expect(isSettingsPath("/settings")).toBe(false);
  });
});

describe("root and legacy redirects", () => {
  it("sends / to the workspace or the welcome page", () => {
    expect(rootTarget("acme")).toBe("/w/acme");
    expect(rootTarget(null)).toBe("/welcome");
    expect(decideLegacyRedirect({ signedIn: true, slug: "acme", pathname: "/" })).toEqual({
      kind: "redirect",
      location: "/w/acme",
    });
    expect(decideLegacyRedirect({ signedIn: true, slug: null, pathname: "/" })).toEqual({
      kind: "welcome",
      location: "/welcome",
    });
  });

  it("shows signed-out visitors the landing page at / and keeps a redirect for sign-in", () => {
    expect(decideLegacyRedirect({ signedIn: false, slug: null, pathname: "/" })).toEqual({
      kind: "landing",
    });
    expect(
      decideLegacyRedirect({ signedIn: false, slug: null, pathname: "/", search: "?x=1" }),
    ).toEqual({ kind: "landing" });
    expect(landingLoginHref()).toBe("/login");
    expect(landingLoginHref("/w/acme/inbox")).toBe("/login?redirect=%2Fw%2Facme%2Finbox");
  });

  it("moves the old screens under the workspace and keeps the query", () => {
    expect(legacyScreenTarget("acme", "/search", "?q=hello&teamspaceId=t1")).toBe(
      "/w/acme/search?q=hello&teamspaceId=t1",
    );
    for (const screen of ["inbox", "trash", "updates", "templates", "settings"])
      expect(legacyScreenTarget("acme", `/${screen}`)).toBe(`/w/acme/${screen}`);
    expect(legacyScreenTarget("acme", "/settings/members", "?x=1")).toBe(
      "/w/acme/settings/members?x=1",
    );
    expect(legacyScreenTarget("acme", "/somepage")).toBeNull();
  });

  it("asks signed-out visitors to log in and come back", () => {
    expect(decideLegacyRedirect({ signedIn: false, slug: null, pathname: "/inbox" })).toEqual({
      kind: "login",
      location: "/login?redirect=%2Finbox",
    });
  });
});

describe("membership notes", () => {
  it("explains paused memberships", () => {
    const base = { status: "active", membershipStatus: "suspended" };
    expect(pausedNote({ ...base, membershipReason: "member_quota" })).toBe("Waiting for a seat");
    expect(pausedNote({ ...base, membershipReason: "no_mapped_role" })).toBe("Needs a server role");
    expect(pausedNote({ ...base, membershipReason: "left_guild" })).toBe("Left the server");
    expect(
      pausedNote({ status: "active", membershipStatus: "removed", membershipReason: null }),
    ).toBe("Removed");
    expect(
      pausedNote({ status: "active", membershipStatus: "active", membershipReason: null }),
    ).toBeNull();
  });
});

describe("/w/[slug] access", () => {
  let env: TestEnv;
  beforeEach(async () => {
    env = installTestEnv();
    await seedWorkspace(env, "ws-b", { slug: "bravo" });
    await seedUser(env, "ann", "owner");
    await seedUser(env, "bea", "owner", { workspaceId: "ws-b" });
  });

  it("resolves the workspace for a member", async () => {
    await signIn("bea");
    const ctx = await ensureWorkspaceAccess("bravo");
    expect(ctx.workspace.id).toBe("ws-b");
  });

  it("404s for a non-member and for an unknown slug", async () => {
    await signIn("ann");
    await expect(ensureWorkspaceAccess("bravo")).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    await expect(ensureWorkspaceAccess("nope")).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
  });
});
