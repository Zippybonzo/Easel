import { describe, expect, it } from "vitest";
import {
  isAuthPath,
  isLoginPath,
  moveId,
  neighbourAfterClose,
  parseDeepLink,
  parseServerInput,
  pathOnServer,
  safePath,
  tabTitle,
} from "../src/main/urls";

describe("parseServerInput", () => {
  it("takes a bare host as https", () => {
    expect(parseServerInput("easel.example.com")).toEqual({
      origin: "https://easel.example.com",
      host: "easel.example.com",
      invite: null,
    });
  });

  it("keeps an explicit scheme and drops paths", () => {
    expect(parseServerInput("  https://easel.example.com/w/acme/inbox ")?.origin).toBe(
      "https://easel.example.com",
    );
    expect(parseServerInput("http://easel.example.com:8080")?.origin).toBe(
      "http://easel.example.com:8080",
    );
  });

  it("gives local servers http", () => {
    expect(parseServerInput("localhost:3000")?.origin).toBe("http://localhost:3000");
    expect(parseServerInput("127.0.0.1:8787")?.origin).toBe("http://127.0.0.1:8787");
    expect(parseServerInput("studio.local")?.origin).toBe("http://studio.local");
  });

  it("reads invite links", () => {
    expect(parseServerInput("https://easel.example.com/join/abc_DEF-123")).toEqual({
      origin: "https://easel.example.com",
      host: "easel.example.com",
      invite: "/join/abc_DEF-123",
    });
  });

  it("refuses things that aren't servers", () => {
    expect(parseServerInput("")).toBeNull();
    expect(parseServerInput("easel")).toBeNull();
    expect(parseServerInput("ftp://easel.example.com")).toBeNull();
    expect(parseServerInput("javascript:alert(1)")).toBeNull();
    expect(parseServerInput("https://user:pass@easel.example.com")).toBeNull();
  });
});

describe("paths", () => {
  it("finds paths on the server only", () => {
    expect(pathOnServer("https://e.example.com/abc?x=1#h", "https://e.example.com")).toBe(
      "/abc?x=1#h",
    );
    expect(pathOnServer("https://evil.example.com/abc", "https://e.example.com")).toBeNull();
    expect(pathOnServer("not a url", "https://e.example.com")).toBeNull();
  });

  it("knows the sign-in pages", () => {
    expect(isLoginPath("/login")).toBe(true);
    expect(isLoginPath("/login?error=password")).toBe(true);
    expect(isLoginPath("/loginx")).toBe(false);
    expect(isAuthPath("/auth/discord/callback?code=1")).toBe(true);
    expect(isAuthPath("/join/abc")).toBe(true);
    expect(isAuthPath("/w/acme")).toBe(false);
  });

  it("only lets plain in-app paths through", () => {
    expect(safePath("/w/acme/chat")).toBe("/w/acme/chat");
    expect(safePath("//evil.example.com")).toBeNull();
    expect(safePath("https://evil.example.com")).toBeNull();
    expect(safePath("/a\nb")).toBeNull();
    expect(safePath(42)).toBeNull();
  });
});

describe("tabs", () => {
  it("titles tabs without the app name", () => {
    expect(tabTitle("Q4 roadmap · Easel")).toBe("Q4 roadmap");
    expect(tabTitle("Easel")).toBe("Easel");
    expect(tabTitle("")).toBe("Easel");
    expect(tabTitle(undefined)).toBe("Easel");
  });

  it("moves a tab, clamping the index", () => {
    expect(moveId(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b", "c"], "a", 99)).toEqual(["b", "c", "a"]);
    expect(moveId(["a", "b"], "z", 0)).toEqual(["a", "b"]);
  });

  it("picks the right neighbour after closing", () => {
    expect(neighbourAfterClose(["a", "b", "c"], "b")).toBe("c");
    expect(neighbourAfterClose(["a", "b", "c"], "c")).toBe("b");
    expect(neighbourAfterClose(["a"], "a")).toBeNull();
  });
});

describe("parseDeepLink", () => {
  const origin = "https://easel.example.com";
  it("opens in-app paths", () => {
    expect(parseDeepLink("easel://open?path=/abc123", origin)).toEqual({
      kind: "open",
      path: "/abc123",
    });
    expect(parseDeepLink("easel:open?path=/w/acme/inbox", origin)).toEqual({
      kind: "open",
      path: "/w/acme/inbox",
    });
    // The older form, from notifications.
    expect(parseDeepLink("easel://?path=/abc", origin)).toEqual({ kind: "open", path: "/abc" });
  });
  it("refuses paths that leave the server", () => {
    expect(parseDeepLink("easel://open?path=//evil.example", origin)).toEqual({ kind: "show" });
    expect(parseDeepLink("easel://open?path=https://evil.example", origin)).toEqual({
      kind: "show",
    });
  });
  it("knows the verbs", () => {
    expect(parseDeepLink("easel://new-page", origin)).toEqual({ kind: "new-page" });
    expect(parseDeepLink("easel://search", origin)).toEqual({ kind: "search" });
    expect(parseDeepLink("easel://agent", origin)).toEqual({ kind: "agent", thread: null });
    expect(parseDeepLink("easel://agent?thread=t_123", origin)).toEqual({
      kind: "agent",
      thread: "t_123",
    });
    expect(parseDeepLink("easel://agent?thread=../x", origin)).toEqual({
      kind: "agent",
      thread: null,
    });
    expect(parseDeepLink("easel://launch-missiles", origin)).toEqual({ kind: "show" });
  });
  it("opens the server's own links and ignores everyone else's", () => {
    expect(parseDeepLink(`${origin}/abc?x=1#b`, origin)).toEqual({
      kind: "open",
      path: "/abc?x=1#b",
    });
    expect(parseDeepLink("https://other.example/abc", origin)).toEqual({ kind: "show" });
    expect(parseDeepLink("not a url", origin)).toEqual({ kind: "show" });
  });
});
