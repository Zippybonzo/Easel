import { macArchFromRenderer, platformFromUserAgent } from "@/lib/desktop-platform";
import type { EaselEnv } from "@/server/cf";
import { handleDesktop, isDesktopRoute, parseRange, parseTarget } from "@/server/desktop/http";
import { upstreamServer } from "@/server/desktop/releases";
import {
  type PublishedRelease,
  classifyFile,
  feedFromRelease,
  pickDownload,
} from "@easel/desktop-bridge/releases";
import { describe, expect, it } from "vitest";

const RELEASE: PublishedRelease = {
  version: "0.2.0",
  publishedAt: "2026-12-10T09:00:00.000Z",
  notes: "- Faster tabs",
  unsignedMac: true,
  files: [
    { name: "Easel-0.2.0-x64.dmg", size: 10, sha256: "aa" },
    { name: "Easel-0.2.0-arm64.dmg", size: 11, sha256: "bb" },
    { name: "Easel-0.2.0-arm64-mac.zip", size: 12 },
    { name: "Easel-Setup-0.2.0-arm64.exe", size: 13 },
    { name: "Easel-Setup-0.2.0-x64.exe", size: 14 },
    { name: "Easel-0.2.0-x86_64.AppImage", size: 15 },
    { name: "easel_0.2.0_amd64.deb", size: 16 },
    { name: "easel_0.2.0_arm64.deb", size: 17 },
  ],
};

describe("classifyFile", () => {
  it("reads OS, architecture and kind from electron-builder's names", () => {
    expect(classifyFile("Easel-0.2.0-arm64.dmg")).toEqual({
      os: "mac",
      arch: "arm64",
      kind: "dmg",
    });
    expect(classifyFile("Easel-0.2.0-mac.zip")).toEqual({ os: "mac", arch: "x64", kind: "zip" });
    expect(classifyFile("Easel-Setup-0.2.0-x64.exe")).toEqual({
      os: "windows",
      arch: "x64",
      kind: "exe",
    });
    expect(classifyFile("Easel-0.2.0-x86_64.AppImage")?.arch).toBe("x64");
    expect(classifyFile("Easel-0.2.0-aarch64.AppImage")?.arch).toBe("arm64");
    expect(classifyFile("easel_0.2.0_amd64.deb")).toEqual({
      os: "linux",
      arch: "x64",
      kind: "deb",
    });
  });

  it("ignores blockmaps, feeds, other zips and unsafe names", () => {
    expect(classifyFile("Easel-Setup-0.2.0-x64.exe.blockmap")).toBeNull();
    expect(classifyFile("latest-mac.yml")).toBeNull();
    expect(classifyFile("source.zip")).toBeNull();
    expect(classifyFile("../Easel.dmg")).toBeNull();
  });
});

describe("feedFromRelease and pickDownload", () => {
  const feed = feedFromRelease(RELEASE, "https://easel.example/desktop/update");

  it("lists installers with absolute links, Macs first and Apple silicon leading", () => {
    expect(feed.downloads.map((d) => d.file)).toEqual([
      "Easel-0.2.0-arm64.dmg",
      "Easel-0.2.0-x64.dmg",
      "Easel-0.2.0-arm64-mac.zip",
      "Easel-Setup-0.2.0-x64.exe",
      "Easel-Setup-0.2.0-arm64.exe",
      "Easel-0.2.0-x86_64.AppImage",
      "easel_0.2.0_amd64.deb",
      "easel_0.2.0_arm64.deb",
    ]);
    expect(feed.downloads[0]!.url).toBe(
      "https://easel.example/desktop/update/Easel-0.2.0-arm64.dmg",
    );
    expect(feed.downloads[0]!.sha256).toBe("bb");
  });

  it("picks the right installer, falling back to the other chip when one is missing", () => {
    expect(pickDownload(feed.downloads, "mac", null)?.file).toBe("Easel-0.2.0-arm64.dmg");
    expect(pickDownload(feed.downloads, "mac", "x64")?.file).toBe("Easel-0.2.0-x64.dmg");
    expect(pickDownload(feed.downloads, "windows", "arm64")?.file).toBe(
      "Easel-Setup-0.2.0-arm64.exe",
    );
    expect(pickDownload(feed.downloads, "linux", "arm64")?.file).toBe(
      "Easel-0.2.0-x86_64.AppImage",
    );
    expect(pickDownload(feed.downloads, "linux", "arm64", "deb")?.file).toBe(
      "easel_0.2.0_arm64.deb",
    );
  });
});

describe("platformFromUserAgent", () => {
  const MAC =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  it("tells the desktop platforms and phones apart", () => {
    expect(platformFromUserAgent(MAC).os).toBe("mac");
    expect(platformFromUserAgent(MAC, null, 5).os).toBe("ios");
    expect(
      platformFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0", '"Windows"'),
    ).toEqual({ os: "windows", arch: null });
    expect(platformFromUserAgent("Mozilla/5.0 (X11; Linux aarch64) Firefox/133.0")).toEqual({
      os: "linux",
      arch: "arm64",
    });
    expect(platformFromUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 9)").os).toBe("android");
    expect(platformFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)").os).toBe(
      "ios",
    );
    expect(platformFromUserAgent("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)").chromeos).toBe(true);
    expect(platformFromUserAgent("curl/8.0").os).toBe("unknown");
  });

  it("reads a Mac's chip from its GPU's name", () => {
    expect(macArchFromRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)")).toBe("arm64");
    expect(macArchFromRenderer("Intel(R) Iris(TM) Plus Graphics 655")).toBe("x64");
    expect(macArchFromRenderer("WebKit WebGL")).toBeNull();
  });
});

describe("parseTarget and parseRange", () => {
  it("reads /desktop/latest targets", () => {
    expect(parseTarget("mac")).toEqual({ os: "mac", arch: null, kind: undefined });
    expect(parseTarget("windows-arm64")).toEqual({ os: "windows", arch: "arm64", kind: undefined });
    expect(parseTarget("linux-deb-x64")).toEqual({ os: "linux", arch: "x64", kind: "deb" });
    expect(parseTarget("mac-deb")).toBeNull();
    expect(parseTarget("beos")).toBeNull();
    expect(parseTarget("mac-x64-extra")).toBeNull();
  });

  it("takes one byte range and leaves the rest to a full response", () => {
    expect(parseRange("bytes=0-99")).toEqual({ offset: 0, length: 100 });
    expect(parseRange("bytes=100-")).toEqual({ offset: 100 });
    expect(parseRange("bytes=-50")).toEqual({ suffix: 50 });
    expect(parseRange("bytes=0-1, 5-9")).toBeNull();
    expect(parseRange("bytes=9-1")).toBeNull();
    expect(parseRange(null)).toBeNull();
  });
});

describe("upstreamServer", () => {
  it("sends a server without releases to Easel's, unless it is Easel's", () => {
    expect(upstreamServer({ APP_URL: "https://easel.acme.dev" }, "https://easel.acme.dev")).toBe(
      "https://easel.zippee.me",
    );
    expect(upstreamServer({ APP_URL: "https://easel.zippee.me" }, "https://x.workers.dev")).toBe(
      null,
    );
    expect(
      upstreamServer({ APP_URL: "https://a.dev", DESKTOP_RELEASE_SERVER: "off" }, "https://a.dev"),
    ).toBeNull();
  });
});

/** Just enough of R2 for the handler: objects with bodies, ranges and etags. */
function fakeBucket(objects: Record<string, string>): R2Bucket {
  const make = (key: string, range?: R2Range) => {
    const text = objects[key]!;
    const bytes = new TextEncoder().encode(text);
    let slice = bytes;
    if (range && "offset" in range) {
      if ((range.offset ?? 0) >= bytes.length) throw new Error("InvalidRange");
      slice = bytes.slice(range.offset, range.length ? range.offset! + range.length : undefined);
    } else if (range && "suffix" in range) {
      slice = bytes.slice(-range.suffix);
    }
    return {
      key,
      size: bytes.length,
      httpEtag: `"etag-${key}"`,
      uploaded: new Date("2026-12-10T00:00:00Z"),
      range,
      body: new Blob([slice]).stream(),
      json: async () => JSON.parse(text),
      writeHttpMetadata: () => {},
    };
  };
  return {
    head: async (key: string) => (key in objects ? make(key) : null),
    get: async (key: string, options?: { range?: R2Range; onlyIf?: Headers }) => {
      if (!(key in objects)) return null;
      const object = make(key, options?.range);
      if (options?.onlyIf?.get("if-none-match") === object.httpEtag) {
        const { body: _body, ...rest } = object;
        return rest;
      }
      return object;
    },
  } as unknown as R2Bucket;
}

describe("handleDesktop", () => {
  const env = (objects: Record<string, string>) =>
    ({ FILES: fakeBucket(objects), APP_URL: "https://easel.example" }) as unknown as EaselEnv;
  const withRelease = env({
    "desktop/latest/release.json": JSON.stringify(RELEASE),
    "desktop/latest/latest-mac.yml": "version: 0.2.0\n",
    "desktop/files/Easel-0.2.0-arm64.dmg": "0123456789",
  });
  const get = (path: string, init?: RequestInit, e = withRelease) =>
    handleDesktop(new Request(`https://easel.example${path}`, init), e);

  it("routes only its own paths", () => {
    const url = (p: string) => new URL(`https://easel.example${p}`);
    expect(isDesktopRoute(url("/desktop/release.json"))).toBe(true);
    expect(isDesktopRoute(url("/desktop/update/latest.yml"))).toBe(true);
    expect(isDesktopRoute(url("/desktop/latest/mac"))).toBe(true);
    expect(isDesktopRoute(url("/desktop"))).toBe(false);
    expect(isDesktopRoute(url("/download"))).toBe(false);
  });

  it("describes the release with links on this server", async () => {
    const response = await get("/desktop/release.json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const json = (await response.json()) as { version: string; downloads: { url: string }[] };
    expect(json.version).toBe("0.2.0");
    expect(json.downloads[0]!.url).toBe(
      "https://easel.example/desktop/update/Easel-0.2.0-arm64.dmg",
    );
  });

  it("serves the feed briefly cached and installers forever, as attachments", async () => {
    const feed = await get("/desktop/update/latest-mac.yml");
    expect(feed.status).toBe(200);
    expect(await feed.text()).toBe("version: 0.2.0\n");
    expect(feed.headers.get("cache-control")).toContain("max-age=60");
    expect(feed.headers.get("content-disposition")).toBeNull();

    const dmg = await get("/desktop/update/Easel-0.2.0-arm64.dmg");
    expect(dmg.headers.get("cache-control")).toContain("immutable");
    expect(dmg.headers.get("content-disposition")).toContain("attachment");
    expect(dmg.headers.get("content-length")).toBe("10");
    expect(await dmg.text()).toBe("0123456789");
  });

  it("answers byte ranges, conditional requests and bad ranges", async () => {
    const part = await get("/desktop/update/Easel-0.2.0-arm64.dmg", {
      headers: { range: "bytes=2-5" },
    });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await part.text()).toBe("2345");

    const tail = await get("/desktop/update/Easel-0.2.0-arm64.dmg", {
      headers: { range: "bytes=-3" },
    });
    expect(tail.headers.get("content-range")).toBe("bytes 7-9/10");

    const same = await get("/desktop/update/Easel-0.2.0-arm64.dmg", {
      headers: { "if-none-match": '"etag-desktop/files/Easel-0.2.0-arm64.dmg"' },
    });
    expect(same.status).toBe(304);

    const past = await get("/desktop/update/Easel-0.2.0-arm64.dmg", {
      headers: { range: "bytes=50-" },
    });
    expect(past.status).toBe(416);
  });

  it("redirects /desktop/latest to the installer", async () => {
    const response = await get("/desktop/latest/mac");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://easel.example/desktop/update/Easel-0.2.0-arm64.dmg",
    );
  });

  it("sends a server with nothing published to the release server", async () => {
    const response = await get("/desktop/update/latest.yml", undefined, env({}));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://easel.zippee.me/desktop/update/latest.yml",
    );
  });

  it("refuses odd names and other methods", async () => {
    expect((await get("/desktop/update/..%2Fsecret")).status).toBe(404);
    expect((await get("/desktop/update/latest.yml", { method: "POST" })).status).toBe(405);
  });
});
