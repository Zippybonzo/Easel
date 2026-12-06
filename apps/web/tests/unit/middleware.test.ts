import { describe, expect, it } from "vitest";

const { config, middleware } = await import("../../middleware");

// Next compiles a matcher entry like this one as an anchored regular expression.
const runs = (path: string) =>
  config.matcher.some((pattern) => new RegExp(`^${pattern}$`).test(path));

describe("middleware matcher", () => {
  it("runs on every page, public page, form and auth route", () => {
    for (const path of [
      "/",
      "/w/easel",
      "/w/easel/settings/members",
      "/01M3XZ82SNQHBPWNBHZQC796CK",
      "/01M3XZ82SNBGR9NH87M50T0J1S/v/01M3XZ82SYS7EYFKXF84NKKYCZ",
      "/p/acme/handbook",
      "/f/token",
      "/login",
      "/auth/discord/callback",
      "/apiary",
    ])
      expect(runs(path), path).toBe(true);
  });

  it("skips static assets and API routes", () => {
    for (const path of [
      "/_next/static/chunks/main.js",
      "/_next/image",
      "/favicon.ico",
      "/logo.svg",
      "/robots.txt",
      "/api/pages/01M3XZ82SNQHBPWNBHZQC796CK",
      "/api/databases/x/query",
      "/api/files/x",
    ])
      expect(runs(path), path).toBe(false);
  });

  it("still sets the page security headers", async () => {
    const { NextRequest } = await import("next/server");
    const response = middleware(new NextRequest("http://localhost/w/easel"));
    expect(response.headers.get("content-security-policy")).toMatch(/script-src 'self' 'nonce-/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});
