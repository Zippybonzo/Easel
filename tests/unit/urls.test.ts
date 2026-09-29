import {
  EMBED_ORIGINS,
  FRAME_ALLOWLIST,
  httpUrl,
  isEmbeddable,
  normaliseEmbedUrl,
} from "@/lib/urls";
import { assertPublicHttpUrl, fetchPublicText } from "@/server/safe-fetch";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { GET: bookmark } = await import("@app/api/bookmark/route");
const { middleware } = await import("../../middleware");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("httpUrl", () => {
  it("keeps only http(s) links", () => {
    expect(httpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(httpUrl(" http://example.com ")).toBe("http://example.com/");
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,hi",
      "vbscript:x",
      "/relative",
      "https://user:pass@example.com",
      "",
      null,
      42,
    ])
      expect(httpUrl(bad)).toBeNull();
  });
});

describe("embeds", () => {
  it("normalises share links to their embeddable form", () => {
    expect(normaliseEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
    expect(normaliseEmbedUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
    expect(normaliseEmbedUrl("https://vimeo.com/12345")).toBe(
      "https://player.vimeo.com/video/12345",
    );
    expect(normaliseEmbedUrl("https://www.loom.com/share/abc")).toBe(
      "https://www.loom.com/embed/abc",
    );
    expect(normaliseEmbedUrl("https://x.com/someone/status/42")).toBe(
      "https://platform.twitter.com/embed/Tweet.html?id=42",
    );
  });

  it("matches origins exactly", () => {
    expect(isEmbeddable(normaliseEmbedUrl("https://www.youtube.com/watch?v=x"))).toBe(true);
    expect(isEmbeddable("https://docs.google.com/document/d/1/preview")).toBe(true);
    for (const bad of [
      "https://evil.test/?youtube.com",
      "https://youtube.com.evil.test/embed/x",
      "https://evil.test/docs.google.com",
      "http://www.youtube.com/embed/x",
      "https://www.youtube.com:8443/embed/x",
      "https://example.com",
      "javascript:alert(1)",
      "https://challenges.cloudflare.com/turnstile",
    ])
      expect(isEmbeddable(bad)).toBe(false);
  });

  it("shares one allow-list with the CSP frame-src", async () => {
    for (const origin of EMBED_ORIGINS) expect(FRAME_ALLOWLIST).toContain(origin);
    const { NextRequest } = await import("next/server");
    const response = middleware(new NextRequest("http://localhost/some-page"));
    const csp = response.headers.get("content-security-policy") ?? "";
    const frameSrc = csp.split("; ").find((d) => d.startsWith("frame-src")) ?? "";
    expect(frameSrc).toBe(`frame-src 'self' ${FRAME_ALLOWLIST.join(" ")}`);
  });
});

describe("assertPublicHttpUrl", () => {
  it("accepts ordinary public sites", () => {
    expect(assertPublicHttpUrl("https://example.com/page").hostname).toBe("example.com");
    expect(assertPublicHttpUrl("http://93.184.216.34/").hostname).toBe("93.184.216.34");
  });

  it.each([
    "ftp://example.com/",
    "file:///etc/passwd",
    "http://localhost:3000/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://printer.local/",
    "http://intranet/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://0.0.0.0/",
    "http://10.1.2.3/",
    "http://172.20.0.1/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://user:pass@example.com/",
    "http://example.com:22/",
  ])("rejects %s", (url) => {
    expect(() => assertPublicHttpUrl(url)).toThrow();
  });
});

describe("fetchPublicText", () => {
  it("re-checks every redirect hop", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPublicText("https://example.com/")).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caps the number of redirects", async () => {
    const fetchMock = vi.fn(
      async () => new Response(null, { status: 301, headers: { location: "/again" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPublicText("https://example.com/", { maxRedirects: 2 })).rejects.toThrow(
      "Too many redirects",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("caps the response size", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x".repeat(10_000), { headers: { "content-type": "text/html" } }),
      ),
    );
    const res = await fetchPublicText("https://example.com/", { maxBytes: 100 });
    expect(res.text).toHaveLength(100);
  });

  it("gives up after the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      ),
    );
    await expect(fetchPublicText("https://example.com/", { timeoutMs: 20 })).rejects.toThrow(
      "aborted",
    );
  });
});

describe("bookmark route", () => {
  let env: TestEnv;

  it("refuses internal addresses before fetching", async () => {
    env = installTestEnv();
    await seedUser(env, "bob");
    signIn("bob");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of [
      "http://127.0.0.1:8787/",
      "http://169.254.169.254/",
      "javascript:alert(1)",
    ]) {
      const { status } = await call(bookmark, {
        path: `/api/bookmark?url=${encodeURIComponent(url)}`,
      });
      expect(status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads metadata from public pages", async () => {
    env = installTestEnv();
    await seedUser(env, "bob");
    signIn("bob");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            '<html><head><meta property="og:title" content="Hello"><meta property="og:image" content="javascript:alert(1)"></head></html>',
            { headers: { "content-type": "text/html" } },
          ),
      ),
    );
    const { status, body } = await call(bookmark, {
      path: `/api/bookmark?url=${encodeURIComponent("https://example.com/post")}`,
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ title: "Hello", imageUrl: "" });
  });
});
