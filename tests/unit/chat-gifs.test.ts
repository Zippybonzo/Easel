import {
  GIF_TOKEN,
  excerpt,
  gifHostAllowed,
  gifToken,
  isJumbo,
  plainBody,
  settleGifs,
  splitGifs,
} from "@/lib/chat/format";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { mapGiphy, mapTenor, searchGifs } = await import("@/server/chat/gifs");
const searchRoute = await import("@app/api/chat/gifs/route");
const mediaRoute = await import("@app/api/chat/gifs/media/route");

const GIPHY = "https://media.giphy.com/media/abc/200.webp";
const TENOR = "https://media.tenor.com/xyz/hello.gif";
const tokens = (body: string) => [...body.matchAll(GIF_TOKEN)].map((m) => m.slice(1));

describe("GIF tokens", () => {
  it("read the size and the URL", () => {
    expect(tokens(`look <gif:480x270:${GIPHY}> and <gif:1x2:${TENOR}>`)).toEqual([
      ["480", "270", GIPHY],
      ["1", "2", TENOR],
    ]);
  });

  it("need https, a size, and no spaces or brackets in the URL", () => {
    expect(tokens("<gif:480x270:http://media.giphy.com/a.gif>")).toEqual([]);
    expect(tokens(`<gif:480:${GIPHY}>`)).toEqual([]);
    expect(tokens("<gif:4x4:https://media.giphy.com/a b.gif>")).toEqual([]);
    expect(tokens("<gif:4x4:https://media.giphy.com/<a>.gif>")).toEqual([]);
  });

  it("round-trip through gifToken and splitGifs, sizes clamped", () => {
    expect(gifToken({ url: GIPHY, width: 0, height: 99999 })).toBe(`<gif:1x2000:${GIPHY}>`);
    expect(splitGifs(`hi <gif:5000x0:${GIPHY}>!`)).toEqual({
      text: "hi !",
      gifs: [{ url: GIPHY, width: 2000, height: 1 }],
    });
  });
});

describe("gifHostAllowed", () => {
  it.each([
    GIPHY,
    "https://media0.giphy.com/media/a/giphy.gif",
    "https://media4.giphy.com/media/a/giphy.gif",
    "https://i.giphy.com/a.webp",
    TENOR,
    "https://c.tenor.com/a/b.gif",
  ])("lets %s through", (url) => {
    expect(gifHostAllowed(url)).toBe(true);
  });

  it.each([
    "http://media.giphy.com/media/abc/200.gif",
    "https://media.giphy.com.evil.com/a.gif",
    "https://evil.com/media.giphy.com/a.gif",
    "https://media.giphy.com@evil.com/a.gif",
    "https://user:pass@media.giphy.com/a.gif",
    "https://media.giphy.com:8443/a.gif",
    "https://media5.giphy.com/a.gif",
    "https://giphy.com/gifs/a",
    "https://tenor.com/view/a",
    "HTTPS://media.giphy.com/a.gif",
    "javascript:alert(1)//media.giphy.com",
    "//media.giphy.com/a.gif",
    "not a url",
    `https://media.giphy.com/${"a".repeat(600)}`,
  ])("refuses %s", (url) => {
    expect(gifHostAllowed(url)).toBe(false);
  });
});

describe("settleGifs", () => {
  it("turns a GIF from anywhere else into the word", () => {
    expect(settleGifs("<gif:10x10:https://evil.com/a.gif>")).toBe("GIF");
    expect(settleGifs("hi <gif:10x10:https://media.giphy.com@evil.com/a.gif>")).toBe("hi GIF");
  });

  it("clamps sizes and keeps the first four", () => {
    expect(settleGifs(`<gif:0x9999:${GIPHY}>`)).toBe(`<gif:1x2000:${GIPHY}>`);
    const five = Array.from({ length: 5 }, () => `<gif:2x2:${GIPHY}>`).join(" ");
    expect(settleGifs(five)).toBe(`${Array(4).fill(`<gif:2x2:${GIPHY}>`).join(" ")} GIF`);
  });
});

describe("GIFs in previews and sizing", () => {
  it("read as GIF", () => {
    expect(plainBody(`<gif:480x270:${GIPHY}>`)).toBe("GIF");
    expect(plainBody(`ha <gif:480x270:${GIPHY}> **yes**`)).toBe("ha GIF yes");
    expect(excerpt(`<gif:480x270:${GIPHY}>`)).toBe("GIF");
  });

  it("are never emoji", () => {
    expect(isJumbo(`<gif:480x270:${GIPHY}>`)).toBe(false);
    expect(isJumbo(`😀 <gif:480x270:${GIPHY}>`)).toBe(false);
    expect(isJumbo("😀")).toBe(true);
  });
});

// ----- Providers -------------------------------------------------------------------------------

const fetchMock = vi.fn();
let env: TestEnv;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const giphyItem = (id: string) => ({
  id,
  title: ` Dance ${id} GIF `,
  images: {
    fixed_height: {
      url: `https://media2.giphy.com/media/${id}/200.gif?cid=abc&rid=200.gif`,
      webp: `https://media2.giphy.com/media/${id}/200.webp?cid=abc&rid=200.webp`,
      width: "356",
      height: "200",
    },
    fixed_width_downsampled: {
      url: `https://media2.giphy.com/media/${id}/200w_d.gif?cid=abc`,
      webp: `https://media2.giphy.com/media/${id}/200w_d.webp?cid=abc`,
      width: "200",
      height: "112",
    },
  },
});

const tenorItem = (id: string) => ({
  id,
  title: "",
  content_description: "Cat waving",
  media_formats: {
    gif: { url: `https://media.tenor.com/${id}AAAAC/cat.gif`, dims: [498, 498] },
    mediumgif: { url: `https://media.tenor.com/${id}AAAAd/cat.gif`, dims: [320, 320] },
    tinygif: { url: `https://media.tenor.com/${id}AAAAM/cat.gif`, dims: [220, 220] },
  },
});

const requested = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { url: new URL(url), init };
};

beforeEach(() => {
  env = installTestEnv();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("provider mapping", () => {
  it("takes GIPHY's WebP at fixed height, without its tracking parameters", () => {
    expect(mapGiphy(giphyItem("abc"))).toEqual({
      id: "giphy:abc",
      url: "https://media2.giphy.com/media/abc/200.webp",
      preview: "https://media2.giphy.com/media/abc/200w_d.webp",
      width: 356,
      height: 200,
      title: "Dance abc GIF",
    });
  });

  it("falls back to the GIF, and drops what it can't size or serve", () => {
    const item = giphyItem("abc");
    item.images.fixed_height.webp = "";
    expect(mapGiphy(item)?.url).toBe("https://media2.giphy.com/media/abc/200.gif");
    expect(mapGiphy({ id: "x", images: {} })).toBeNull();
    const elsewhere = giphyItem("abc");
    elsewhere.images.fixed_height.webp = "https://evil.com/a.webp";
    elsewhere.images.fixed_height.url = "https://evil.com/a.gif";
    expect(mapGiphy(elsewhere)).toBeNull();
  });

  it("takes Tenor's medium GIF and its tiny one for the grid", () => {
    expect(mapTenor(tenorItem("t1"))).toEqual({
      id: "tenor:t1",
      url: "https://media.tenor.com/t1AAAAd/cat.gif",
      preview: "https://media.tenor.com/t1AAAAM/cat.gif",
      width: 320,
      height: 320,
      title: "Cat waving",
    });
  });
});

describe("searchGifs", () => {
  it("answers with no provider when no key is set", async () => {
    expect(await searchGifs("cats")).toEqual({ provider: null, results: [], next: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefers GIPHY, searching with a content rating and paging by offset", async () => {
    env.GIPHY_API_KEY = "giphy-key";
    env.TENOR_API_KEY = "tenor-key";
    fetchMock.mockResolvedValue(
      reply({
        data: [giphyItem("a"), giphyItem("b")],
        pagination: { total_count: 100, count: 2, offset: 24 },
      }),
    );
    const page = await searchGifs("  Happy   DANCE ", "24");
    const { url, init } = requested();
    expect(url.origin + url.pathname).toBe("https://api.giphy.com/v1/gifs/search");
    expect(url.searchParams.get("q")).toBe("happy dance");
    expect(url.searchParams.get("offset")).toBe("24");
    expect(url.searchParams.get("rating")).toBe("pg-13");
    expect(url.searchParams.get("api_key")).toBe("giphy-key");
    // Nothing about who is searching goes along.
    expect(url.searchParams.has("random_id")).toBe(false);
    expect(Object.keys((init.headers as Record<string, string>) ?? {})).toEqual(["accept"]);
    expect(page.provider).toBe("giphy");
    expect(page.results.map((r) => r.id)).toEqual(["giphy:a", "giphy:b"]);
    expect(page.next).toBe("26");
    expect(JSON.stringify(page)).not.toContain("giphy-key");
  });

  it("shows GIPHY's trending for an empty search and stops at the last page", async () => {
    env.GIPHY_API_KEY = "giphy-key";
    fetchMock.mockResolvedValue(
      reply({ data: [giphyItem("a")], pagination: { total_count: 1, count: 1, offset: 0 } }),
    );
    const page = await searchGifs("");
    expect(requested().url.pathname).toBe("/v1/gifs/trending");
    expect(requested().url.searchParams.has("q")).toBe(false);
    expect(page.next).toBeNull();
  });

  it("uses Tenor's featured list and position, with a fixed client key", async () => {
    env.TENOR_API_KEY = "tenor-key";
    fetchMock.mockResolvedValue(reply({ results: [tenorItem("t1")], next: "CAgQAA" }));
    const page = await searchGifs("", "CAQQAA");
    const { url } = requested();
    expect(url.origin + url.pathname).toBe("https://tenor.googleapis.com/v2/featured");
    expect(url.searchParams.get("client_key")).toBe("easel");
    expect(url.searchParams.get("contentfilter")).toBe("medium");
    expect(url.searchParams.get("pos")).toBe("CAQQAA");
    expect(page).toMatchObject({ provider: "tenor", next: "CAgQAA" });
    expect(page.results).toHaveLength(1);

    fetchMock.mockResolvedValue(reply({ results: [tenorItem("t2")], next: "" }));
    const last = await searchGifs("cats");
    expect(requested(1).url.pathname).toBe("/v2/search");
    expect(last.next).toBeNull();
  });

  it("says so when the provider fails, without the key", async () => {
    env.GIPHY_API_KEY = "giphy-key";
    fetchMock.mockResolvedValue(reply({ message: "Invalid key" }, 403));
    await expect(searchGifs("cats")).rejects.toMatchObject({ code: "upstream_failed" });
    fetchMock.mockResolvedValue(reply({}, 429));
    await expect(searchGifs("dogs")).rejects.toMatchObject({ code: "rate_limited" });
  });
});

// ----- Routes ----------------------------------------------------------------------------------

describe("GIF routes", () => {
  beforeEach(async () => {
    await seedUser(env, "ann");
    signIn("ann");
  });

  it("are for members only", async () => {
    signIn(null);
    expect((await call(searchRoute.GET, { path: "/api/chat/gifs?q=cats" })).status).toBe(401);
    expect(
      (await call(mediaRoute.GET, { path: `/api/chat/gifs/media?u=${encodeURIComponent(GIPHY)}` }))
        .status,
    ).toBe(401);
    await seedUser(env, "gus", "guest");
    signIn("gus");
    expect((await call(searchRoute.GET, { path: "/api/chat/gifs?q=cats" })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("search answers with nothing set up rather than an error", async () => {
    const res = await call(searchRoute.GET, { path: "/api/chat/gifs" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ provider: null, results: [], next: null });
  });

  it("search passes the query and page through", async () => {
    env.GIPHY_API_KEY = "giphy-key";
    fetchMock.mockResolvedValue(
      reply({ data: [giphyItem("a")], pagination: { total_count: 50, count: 1 } }),
    );
    const res = await call(searchRoute.GET, { path: "/api/chat/gifs?q=cats&next=24" });
    expect(res.status).toBe(200);
    expect(res.body.results[0].url).toBe("https://media2.giphy.com/media/a/200.webp");
    expect(requested().url.searchParams.get("offset")).toBe("24");
    expect(res.response.headers.get("cache-control")).toBe("private, max-age=300");
  });

  const media = (u: string) =>
    call(mediaRoute.GET, { path: `/api/chat/gifs/media?u=${encodeURIComponent(u)}` });
  const image = (type = "image/webp", status = 200, headers: Record<string, string> = {}) =>
    new Response(status === 200 ? new Uint8Array([1, 2, 3]) : null, {
      status,
      headers: { "content-type": type, ...headers },
    });

  it("media streams an allowed picture with long caching", async () => {
    fetchMock.mockResolvedValue(image());
    const res = await media(GIPHY);
    expect(res.status).toBe(200);
    expect(res.response.headers.get("content-type")).toBe("image/webp");
    expect(res.response.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
    expect(new Uint8Array(await res.response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const { url, init } = requested();
    expect(url.toString()).toBe(GIPHY);
    expect(init.redirect).toBe("manual");
    expect(init.credentials).toBeUndefined();
    expect((init as { cf?: unknown }).cf).toEqual({ cacheEverything: true, cacheTtl: 86400 });
  });

  it.each([
    "https://evil.com/a.gif",
    "https://media.giphy.com.evil.com/a.gif",
    "https://media.giphy.com@evil.com/a.gif",
    "http://media.giphy.com/a.gif",
  ])("media refuses %s without fetching it", async (u) => {
    expect((await media(u)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("media refuses what isn't an image, or isn't there", async () => {
    fetchMock.mockResolvedValueOnce(image("text/html"));
    expect((await media(GIPHY)).status).toBe(404);
    fetchMock.mockResolvedValueOnce(image("image/svg+xml"));
    expect((await media(GIPHY)).status).toBe(404);
    fetchMock.mockResolvedValueOnce(image("image/gif", 404));
    expect((await media(GIPHY)).status).toBe(404);
  });

  it("media follows a redirect only while it stays on the allowed hosts", async () => {
    fetchMock.mockResolvedValueOnce(image("text/plain", 302, { location: "https://evil.com/x" }));
    expect((await media(GIPHY)).status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock
      .mockResolvedValueOnce(image("text/plain", 301, { location: "/media/abc/other.gif" }))
      .mockResolvedValueOnce(image("image/gif"));
    const res = await media(GIPHY);
    expect(res.status).toBe(200);
    expect(requested(2).url.toString()).toBe("https://media.giphy.com/media/abc/other.gif");
  });
});
