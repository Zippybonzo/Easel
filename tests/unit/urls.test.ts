import { EMBED_SANDBOX, embedSource } from "@/editor/embed-url";
import { FRAME_SOURCES, contentSecurityPolicy } from "@/lib/csp";
import { frameVerdict } from "@/lib/frame-policy";
import { httpUrl, isEmbeddable } from "@/lib/urls";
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
    expect(embedSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
    expect(embedSource("https://youtu.be/dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
    expect(embedSource("https://vimeo.com/12345")).toBe("https://player.vimeo.com/video/12345");
    expect(embedSource("https://www.loom.com/share/abc")).toBe("https://www.loom.com/embed/abc");
    expect(embedSource("https://x.com/someone/status/42")).toBe(
      "https://platform.twitter.com/embed/Tweet.html?id=42",
    );
  });

  it("frames any public https site but nothing else", () => {
    for (const good of [
      "https://www.youtube.com/embed/x",
      "https://docs.google.com/document/d/1/preview",
      "https://example.com",
      "https://indify.co/widgets/live/clock/abc",
      "https://example.com:8443/widget",
    ])
      expect(isEmbeddable(good)).toBe(true);
    for (const bad of [
      "http://www.youtube.com/embed/x",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://user:pw@example.com/",
      "https://localhost/x",
      "https://app.localhost/x",
      "https://127.0.0.1/",
      "https://[::1]/",
      "https://intranet/",
      "not a url",
    ])
      expect(isEmbeddable(bad)).toBe(false);
  });

  it("sandboxes embeds without top navigation or modal dialogs", () => {
    const flags = EMBED_SANDBOX.split(" ");
    expect(flags).toEqual(expect.arrayContaining(["allow-scripts", "allow-same-origin"]));
    for (const flag of flags) expect(flag).not.toMatch(/top-navigation|modals|downloads/);
  });
});

describe("content security policy", () => {
  const directives = (csp: string) =>
    Object.fromEntries(
      csp.split("; ").map((d) => {
        const [name, ...values] = d.split(" ");
        return [name, values.join(" ")];
      }),
    );

  it("lets any https site be framed while everything else stays locked down", () => {
    const csp = directives(contentSecurityPolicy({ nonce: "abc", embeddable: false }));
    expect(csp["frame-src"]).toBe(FRAME_SOURCES.join(" "));
    expect(csp["frame-src"]).not.toContain("*");
    expect(csp["frame-src"]).not.toContain("http:");
    expect(csp["object-src"]).toBe("'none'");
    expect(csp["base-uri"]).toBe("'self'");
    expect(csp["form-action"]).toBe("'self'");
    expect(csp["frame-ancestors"]).toBe("'none'");
    expect(csp["script-src"]).toContain("'nonce-abc'");
    expect(csp["script-src"]).not.toContain("unsafe-eval");
    expect(csp["default-src"]).toBe("'self'");
  });

  it("allows unsafe-eval for the dev client only outside production", () => {
    const original = process.env.NODE_ENV;
    try {
      vi.stubEnv("NODE_ENV", "development");
      expect(contentSecurityPolicy({ nonce: "abc", embeddable: false })).toContain("'unsafe-eval'");
      vi.stubEnv("NODE_ENV", "production");
      const prod = contentSecurityPolicy({ nonce: "abc", embeddable: false });
      expect(prod).not.toContain("unsafe-eval");
      expect(prod).toContain(
        "script-src 'self' 'nonce-abc' 'strict-dynamic' 'unsafe-inline' https://challenges.cloudflare.com;",
      );
    } finally {
      vi.stubEnv("NODE_ENV", original ?? "test");
    }
  });

  it("only lets published pages and forms be framed by other sites", async () => {
    const { NextRequest } = await import("next/server");
    const page = middleware(new NextRequest("http://localhost/some-page"));
    const published = middleware(new NextRequest("http://localhost/p/abc"));
    const pageCsp = directives(page.headers.get("content-security-policy") ?? "");
    const publishedCsp = directives(published.headers.get("content-security-policy") ?? "");
    expect(pageCsp["frame-src"]).toBe("'self' https:");
    expect(pageCsp["frame-ancestors"]).toBe("'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(publishedCsp["frame-ancestors"]).toBe("*");
    expect(published.headers.get("x-frame-options")).toBeNull();
  });
});

describe("frameVerdict", () => {
  const headers = (init: Record<string, string>) => new Headers(init);
  const app = "https://easel.example";

  it("allows sites that send no framing policy", () => {
    expect(frameVerdict(headers({}), app)).toBe("allowed");
  });

  it("honours X-Frame-Options", () => {
    expect(frameVerdict(headers({ "x-frame-options": "DENY" }), app)).toBe("blocked");
    expect(frameVerdict(headers({ "x-frame-options": "sameorigin" }), app)).toBe("blocked");
    expect(frameVerdict(headers({ "x-frame-options": "ALLOW-FROM https://x" }), app)).toBe(
      "allowed",
    );
  });

  it("lets frame-ancestors override X-Frame-Options", () => {
    expect(
      frameVerdict(
        headers({
          "x-frame-options": "DENY",
          "content-security-policy": "default-src 'self'; frame-ancestors https://*.example",
        }),
        app,
      ),
    ).toBe("allowed");
  });

  it("matches frame-ancestors sources like a browser", () => {
    const csp = (value: string) => headers({ "content-security-policy": value });
    expect(frameVerdict(csp("frame-ancestors 'none'"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors 'self'"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors *"), app)).toBe("allowed");
    expect(frameVerdict(csp("frame-ancestors https:"), app)).toBe("allowed");
    expect(frameVerdict(csp("frame-ancestors http:"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors easel.example"), app)).toBe("allowed");
    expect(frameVerdict(csp("frame-ancestors https://other.example"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors https://easel.example:8443"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors 'self' https://notion.so"), app)).toBe("blocked");
    expect(frameVerdict(csp("frame-ancestors *, frame-ancestors 'none'"), app)).toBe("blocked");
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
