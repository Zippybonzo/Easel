import { zPageCover } from "@/lib/zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { searchUnsplash, trackUnsplashDownload } = await import("@/server/unsplash");
const searchRoute = await import("@app/api/unsplash/search/route");
const downloadRoute = await import("@app/api/unsplash/photos/[id]/download/route");

const fetchMock = vi.fn();
let env: TestEnv;
let cached: Map<string, Response>;
const edgeCache = {
  match: async (request: Request) => cached.get(request.url)?.clone(),
  put: async (request: Request, response: Response) => {
    cached.set(request.url, response);
  },
  delete: async (request: Request) => cached.delete(request.url),
};
const cacheEntry = (key: string) =>
  [...cached.keys()].some((url) => url.endsWith(`/__edge-cache/${encodeURIComponent(key)}`));

const rawPhoto = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  alt_description: "a lake at dawn",
  description: "Early morning",
  color: "#336699",
  width: 6000,
  height: 4000,
  urls: { raw: `https://images.unsplash.com/photo-${id}?ixid=abc123&ixlib=rb-4.1.0` },
  user: { name: "Ann Lee", links: { html: "https://unsplash.com/@annlee" } },
  ...extra,
});

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const searchBody = (count: number, totalPages = 3) => ({
  total: count * totalPages,
  total_pages: totalPages,
  results: Array.from({ length: count }, (_, i) => rawPhoto(`p${i}`)),
});

const requested = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { url, parsed: new URL(url), headers: init.headers as Record<string, string> };
};

beforeEach(() => {
  env = installTestEnv();
  env.UNSPLASH_ACCESS_KEY = "test-key";
  fetchMock.mockReset();
  cached = new Map();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("caches", { default: edgeCache });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchUnsplash", () => {
  it("searches landscape photos with the api headers and a normalized query", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(2)));
    await searchUnsplash("  Mountain   LAKE ", 2);

    const { url, headers } = requested();
    expect(url).toBe(
      "https://api.unsplash.com/search/photos?query=mountain+lake&per_page=24&page=2&orientation=landscape&content_filter=high",
    );
    expect(headers.Authorization).toBe("Client-ID test-key");
    expect(headers["Accept-Version"]).toBe("v1");
  });

  it("lists popular photos when the query is empty", async () => {
    fetchMock.mockResolvedValue(reply([rawPhoto("a")]));
    await searchUnsplash("   ", 3);
    expect(requested().url).toBe(
      "https://api.unsplash.com/photos?order_by=popular&per_page=24&page=3",
    );
  });

  it("trims each photo and builds image urls with the url api", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(1)));
    const { photos } = await searchUnsplash("lake", 1);

    expect(photos).toHaveLength(1);
    const photo = photos[0]!;
    expect(Object.keys(photo).sort()).toEqual(
      ["alt", "author", "color", "cover", "height", "id", "ixid", "thumb", "width"].sort(),
    );
    expect(photo).toMatchObject({
      id: "p0",
      ixid: "abc123",
      alt: "a lake at dawn",
      color: "#336699",
      width: 6000,
      height: 4000,
    });

    const thumb = new URL(photo.thumb);
    expect(thumb.origin + thumb.pathname).toBe("https://images.unsplash.com/photo-p0");
    expect(Object.fromEntries(thumb.searchParams)).toEqual({
      ixid: "abc123",
      ixlib: "rb-4.1.0",
      w: "400",
      h: "260",
      fit: "crop",
      q: "70",
      auto: "format",
    });

    const cover = new URL(photo.cover);
    expect(cover.origin + cover.pathname).toBe("https://images.unsplash.com/photo-p0");
    expect(Object.fromEntries(cover.searchParams)).toEqual({
      ixid: "abc123",
      ixlib: "rb-4.1.0",
      w: "2400",
      fit: "max",
      q: "80",
      auto: "format",
    });
  });

  it("prefers the ixid from download_location for download tracking", async () => {
    fetchMock.mockResolvedValue(
      reply({
        total_pages: 1,
        results: [
          rawPhoto("d1", {
            links: {
              download_location: "https://api.unsplash.com/photos/d1/download?ixid=fromDownload",
            },
          }),
          rawPhoto("d2", { urls: { raw: "https://images.unsplash.com/photo-d2" } }),
        ],
      }),
    );
    const { photos } = await searchUnsplash("lake", 1);
    expect(photos.map((photo) => photo.ixid)).toEqual(["fromDownload", null]);
  });

  it("links the author with referral params", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(1)));
    const { photos } = await searchUnsplash("lake", 1);
    const { author } = photos[0]!;

    expect(author.name).toBe("Ann Lee");
    const link = new URL(author.url);
    expect(link.origin + link.pathname).toBe("https://unsplash.com/@annlee");
    expect(link.searchParams.get("utm_source")).toBe("easel");
    expect(link.searchParams.get("utm_medium")).toBe("referral");
  });

  it("falls back from alt_description to description to an empty string", async () => {
    fetchMock.mockResolvedValue(
      reply({
        total_pages: 1,
        results: [
          rawPhoto("a", { alt_description: null }),
          rawPhoto("b", { alt_description: null, description: null }),
        ],
      }),
    );
    const { photos } = await searchUnsplash("lake", 1);
    expect(photos.map((p) => p.alt)).toEqual(["Early morning", ""]);
  });

  it("reports hasMore from total_pages for searches", async () => {
    fetchMock.mockResolvedValueOnce(reply(searchBody(2, 3)));
    expect((await searchUnsplash("lake", 2)).hasMore).toBe(true);
    fetchMock.mockResolvedValueOnce(reply(searchBody(2, 3)));
    expect((await searchUnsplash("lake", 3)).hasMore).toBe(false);
  });

  it("reports hasMore from the page size for the popular list", async () => {
    fetchMock.mockResolvedValueOnce(
      reply(Array.from({ length: 24 }, (_, i) => rawPhoto(`full${i}`))),
    );
    expect((await searchUnsplash("", 1)).hasMore).toBe(true);
    fetchMock.mockResolvedValueOnce(reply([rawPhoto("short")]));
    expect((await searchUnsplash("", 2)).hasMore).toBe(false);
  });

  it("serves repeat searches from the cache without calling unsplash", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(2)));
    const first = await searchUnsplash("Lake", 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cacheEntry("unsplash:v1:lake:1")).toBe(true);

    const second = await searchUnsplash("  lake ", 1);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(reply(searchBody(2)));
    await searchUnsplash("lake", 2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caches the popular list under an empty query key", async () => {
    fetchMock.mockResolvedValue(reply([rawPhoto("a")]));
    await searchUnsplash("", 1);
    await searchUnsplash("", 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cacheEntry("unsplash:v1::1")).toBe(true);
  });

  it("expires cached results after an hour", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(1)));
    await searchUnsplash("lake", 1);
    const [entry] = [...cached.values()];
    expect(entry?.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("throws unsplash_not_configured with a 503 when the key is missing", async () => {
    env.UNSPLASH_ACCESS_KEY = undefined;
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({
      code: "unsplash_not_configured",
      status: 503,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([403, 429])("maps an upstream %i to a 429 unsplash_rate_limited", async (status) => {
    fetchMock.mockResolvedValue(reply({ errors: ["Rate Limit Exceeded"] }, status));
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({
      code: "unsplash_rate_limited",
      status: 429,
      message: expect.stringMatching(/try again/i),
    });
    expect(cacheEntry("unsplash:v1:lake:1")).toBe(false);
  });

  it("maps other upstream failures to a 502", async () => {
    fetchMock.mockResolvedValueOnce(reply({ errors: ["boom"] }, 500));
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({ status: 502 });

    fetchMock.mockResolvedValueOnce(reply({ errors: ["bad key"] }, 401));
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({ status: 502 });

    fetchMock.mockRejectedValueOnce(new TypeError("network down"));
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({ status: 502 });

    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    await expect(searchUnsplash("lake", 1)).rejects.toMatchObject({ status: 502 });
  });
});

describe("trackUnsplashDownload", () => {
  it("hits the download endpoint with the api headers", async () => {
    fetchMock.mockResolvedValue(reply({ url: "https://images.unsplash.com/x" }));
    await trackUnsplashDownload("abc_123-XYZ");

    const { url, headers } = requested();
    expect(url).toBe("https://api.unsplash.com/photos/abc_123-XYZ/download");
    expect(headers.Authorization).toBe("Client-ID test-key");
    expect(headers["Accept-Version"]).toBe("v1");
  });

  it("passes the ixid through to the download endpoint", async () => {
    fetchMock.mockResolvedValue(reply({ url: "https://images.unsplash.com/x" }));
    await trackUnsplashDownload("abc", "M3w1MjM0NTZ8MHwx");
    expect(requested().url).toBe(
      "https://api.unsplash.com/photos/abc/download?ixid=M3w1MjM0NTZ8MHwx",
    );
  });

  it("rejects a malformed ixid without calling unsplash", async () => {
    await expect(trackUnsplashDownload("abc", "a&b=c")).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["", "a b", "../secret", "abc/download", "x?y=1", "x#y", "a".repeat(65)])(
    "rejects the invalid id %j without calling unsplash",
    async (id) => {
      await expect(trackUnsplashDownload(id)).rejects.toMatchObject({
        code: "bad_request",
        status: 400,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("throws unsplash_not_configured when the key is missing", async () => {
    env.UNSPLASH_ACCESS_KEY = undefined;
    await expect(trackUnsplashDownload("abc")).rejects.toMatchObject({
      code: "unsplash_not_configured",
      status: 503,
    });
  });
});

describe("unsplash routes", () => {
  beforeEach(async () => {
    await seedUser(env, "ann");
    signIn("ann");
  });

  it("requires a signed-in user", async () => {
    signIn(null);
    expect((await call(searchRoute.GET, { path: "/api/unsplash/search?query=lake" })).status).toBe(
      401,
    );
    expect((await call(downloadRoute.POST, { method: "POST", params: { id: "abc" } })).status).toBe(
      401,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns trimmed photos with private cache headers", async () => {
    fetchMock.mockResolvedValue(reply(searchBody(2)));
    const res = await call(searchRoute.GET, { path: "/api/unsplash/search?query=lake&page=2" });
    expect(res.status).toBe(200);
    expect(res.body.photos).toHaveLength(2);
    expect(res.body.hasMore).toBe(true);
    expect(res.response.headers.get("cache-control")).toMatch(/^private, max-age=\d+$/);
    expect(requested().parsed.searchParams.get("page")).toBe("2");
  });

  it("defaults to the first page of popular photos", async () => {
    fetchMock.mockResolvedValue(reply([rawPhoto("a")]));
    const res = await call(searchRoute.GET, { path: "/api/unsplash/search" });
    expect(res.status).toBe(200);
    expect(requested().url).toBe(
      "https://api.unsplash.com/photos?order_by=popular&per_page=24&page=1",
    );
  });

  it.each(["page=0", "page=51", "page=1.5", "page=abc", `query=${"x".repeat(101)}`])(
    "rejects the search query %s",
    async (qs) => {
      const res = await call(searchRoute.GET, { path: `/api/unsplash/search?${qs}` });
      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("surfaces the not-configured error to the client", async () => {
    env.UNSPLASH_ACCESS_KEY = undefined;
    const res = await call(searchRoute.GET, { path: "/api/unsplash/search" });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("unsplash_not_configured");
  });

  it("responds 204 once the download is tracked", async () => {
    fetchMock.mockResolvedValue(reply({ url: "https://images.unsplash.com/x" }));
    const res = await call(downloadRoute.POST, { method: "POST", params: { id: "abc123" } });
    expect(res.status).toBe(204);
    expect(requested().url).toBe("https://api.unsplash.com/photos/abc123/download");
  });

  it("forwards the ixid from the request body", async () => {
    fetchMock.mockResolvedValue(reply({ url: "https://images.unsplash.com/x" }));
    const res = await call(downloadRoute.POST, {
      method: "POST",
      params: { id: "abc123" },
      body: { ixid: "M3w1" },
    });
    expect(res.status).toBe(204);
    expect(requested().url).toBe("https://api.unsplash.com/photos/abc123/download?ixid=M3w1");
  });

  it("rejects a malformed id on the download route", async () => {
    const res = await call(downloadRoute.POST, { method: "POST", params: { id: "a b" } });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("unsplash cover credit", () => {
  const cover = (credit: unknown) =>
    zPageCover.safeParse({ type: "external", url: "https://images.unsplash.com/photo-1", credit });

  it("keeps a credit that links to unsplash", () => {
    const parsed = cover({
      source: "unsplash",
      name: "Ann Lee",
      url: "https://unsplash.com/@annlee",
    });
    expect(parsed.success && parsed.data).toMatchObject({
      credit: { source: "unsplash", name: "Ann Lee", url: "https://unsplash.com/@annlee" },
    });
  });

  it.each([
    "javascript:alert(1)",
    "https://evil.example/@annlee",
    "https://unsplash.com.evil.example/",
  ])("rejects a credit link to %s", (url) => {
    expect(cover({ source: "unsplash", name: "Ann Lee", url }).success).toBe(false);
  });
});
