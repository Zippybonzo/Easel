import { gifHostAllowed } from "@/lib/chat/format";
import { AppError, badRequest, notFound, rateLimited } from "@/lib/errors";
import { edgeGetJson, edgePutJson } from "../cache/edge";
import { env } from "../cf";

/**
 * GIF search for Easel Chat, through GIPHY or Tenor (whichever has a key; GIPHY if both). The
 * search runs here so the key never reaches a browser, and the pictures come back through
 * `proxyGifMedia` so the providers never see who is looking. Nothing about the person searching
 * is sent: no ids, no IP, no locale.
 */

export type GifProvider = "giphy" | "tenor";
export type GifResult = {
  id: string;
  /** The rendition a message carries: moderate size, animated. */
  url: string;
  /** A small one for the picker's grid. */
  preview: string;
  width: number;
  height: number;
  title: string;
};
export type GifPage = { provider: GifProvider | null; results: GifResult[]; next: string | null };

const PAGE_SIZE = 24;
const CACHE_TTL_SECONDS = 15 * 60;
const MAX_QUERY_LENGTH = 100;
/** GIPHY refuses offsets past this. */
const GIPHY_MAX_OFFSET = 4999;
/** Tenor asks every integration to name itself; a fixed string says nothing about the person. */
const TENOR_CLIENT_KEY = "easel";

export function gifProvider(): { kind: GifProvider; key: string } | null {
  const e = env();
  if (e.GIPHY_API_KEY) return { kind: "giphy", key: e.GIPHY_API_KEY };
  if (e.TENOR_API_KEY) return { kind: "tenor", key: e.TENOR_API_KEY };
  return null;
}

const normalizeQuery = (query: string): string =>
  query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);

const size = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/** GIPHY adds tracking parameters to its media URLs; the picture doesn't need them. */
function bareUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    const bare = `${url.origin}${url.pathname}`;
    return gifHostAllowed(bare) ? bare : null;
  } catch {
    return null;
  }
}

async function providerFetch(url: string, name: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AppError("upstream_failed", `${name} couldn’t be reached. Try again in a moment.`);
  }
  if (res.status === 429) {
    await res.body?.cancel();
    throw rateLimited(`${name} is getting too many searches right now. Try again shortly.`);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new AppError("upstream_failed", `${name} search isn’t working right now.`);
  }
  try {
    return await res.json();
  } catch {
    throw new AppError("upstream_failed", `${name} sent an unreadable response.`);
  }
}

// ----- GIPHY ----------------------------------------------------------------------------------

type GiphyRendition = { url?: string; webp?: string; width?: string; height?: string };
type GiphyItem = {
  id?: string;
  title?: string;
  images?: Record<string, GiphyRendition | undefined>;
};

/** WebP where GIPHY has it (it is animated and much smaller), else the GIF. */
const giphySource = (r: GiphyRendition | undefined) => bareUrl(r?.webp) ?? bareUrl(r?.url);

export function mapGiphy(item: GiphyItem): GifResult | null {
  const images = item.images ?? {};
  const sent = images.fixed_height ?? images.downsized_medium;
  const url = giphySource(sent);
  const width = size(sent?.width);
  const height = size(sent?.height);
  if (!item.id || !url || !width || !height) return null;
  const preview =
    giphySource(images.fixed_width_downsampled) ??
    giphySource(images.fixed_width_small) ??
    giphySource(images.fixed_width) ??
    url;
  return {
    id: `giphy:${item.id}`,
    url,
    preview,
    width,
    height,
    title: item.title?.trim() || "GIF",
  };
}

async function searchGiphy(key: string, q: string, next: string | null): Promise<GifPage> {
  const offset = next && /^\d{1,4}$/.test(next) ? Number(next) : 0;
  const params = new URLSearchParams({
    api_key: key,
    limit: String(PAGE_SIZE),
    offset: String(offset),
    rating: "pg-13",
    bundle: "messaging_non_clips",
  });
  if (q) params.set("q", q);
  const body = (await providerFetch(
    `https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}?${params}`,
    "GIPHY",
  )) as { data?: GiphyItem[]; pagination?: { total_count?: number; count?: number } } | null;
  if (!Array.isArray(body?.data))
    throw new AppError("upstream_failed", "GIPHY sent an unreadable response.");
  const results = body.data.map(mapGiphy).filter((r): r is GifResult => !!r);
  const count = size(body.pagination?.count) || body.data.length;
  const total = size(body.pagination?.total_count);
  const after = offset + count;
  const more = count > 0 && after <= GIPHY_MAX_OFFSET && (total ? after < total : true);
  return { provider: "giphy", results, next: more ? String(after) : null };
}

// ----- Tenor ----------------------------------------------------------------------------------

type TenorFormat = { url?: string; dims?: number[] };
type TenorItem = {
  id?: string;
  title?: string;
  content_description?: string;
  media_formats?: Record<string, TenorFormat | undefined>;
};

export function mapTenor(item: TenorItem): GifResult | null {
  const formats = item.media_formats ?? {};
  const sent = formats.mediumgif ?? formats.gif ?? formats.tinygif;
  const url = bareUrl(sent?.url);
  const width = size(sent?.dims?.[0]);
  const height = size(sent?.dims?.[1]);
  if (!item.id || !url || !width || !height) return null;
  const preview = bareUrl(formats.tinygif?.url) ?? bareUrl(formats.nanogif?.url) ?? url;
  const title = (item.content_description || item.title || "").trim() || "GIF";
  return { id: `tenor:${item.id}`, url, preview, width, height, title };
}

async function searchTenor(key: string, q: string, next: string | null): Promise<GifPage> {
  const params = new URLSearchParams({
    key,
    client_key: TENOR_CLIENT_KEY,
    limit: String(PAGE_SIZE),
    contentfilter: "medium",
    media_filter: "mediumgif,gif,tinygif,nanogif",
  });
  if (q) params.set("q", q);
  if (next) params.set("pos", next);
  const body = (await providerFetch(
    `https://tenor.googleapis.com/v2/${q ? "search" : "featured"}?${params}`,
    "Tenor",
  )) as { results?: TenorItem[]; next?: string } | null;
  if (!Array.isArray(body?.results))
    throw new AppError("upstream_failed", "Tenor sent an unreadable response.");
  const results = body.results.map(mapTenor).filter((r): r is GifResult => !!r);
  // Tenor says "no more" with an empty (or zero) position.
  const pos = typeof body.next === "string" && body.next !== "0" ? body.next : "";
  return { provider: "tenor", results, next: pos && body.results.length ? pos : null };
}

// ----- Search ---------------------------------------------------------------------------------

/** An empty query is what's trending. Without a key there's nothing to search, which isn't an error. */
export async function searchGifs(query: string, next: string | null = null): Promise<GifPage> {
  const provider = gifProvider();
  if (!provider) return { provider: null, results: [], next: null };
  const q = normalizeQuery(query);
  const cacheKey = `gifs:v1:${provider.kind}:${q}:${next ?? ""}`;
  const cached = await edgeGetJson<GifPage>(cacheKey);
  if (cached) return cached;
  const page =
    provider.kind === "giphy"
      ? await searchGiphy(provider.key, q, next)
      : await searchTenor(provider.key, q, next);
  await edgePutJson(cacheKey, page, CACHE_TTL_SECONDS);
  return page;
}

// ----- Media proxy ----------------------------------------------------------------------------

const IMAGE_TYPES = new Set(["image/gif", "image/webp", "image/png", "image/jpeg"]);
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 2;

/**
 * Fetches a GIF for a browser so the provider sees the Worker, not the viewer. Only from the
 * allowed hosts, https, no credentials, and a redirect is followed only if it stays on them.
 */
export async function proxyGifMedia(raw: string): Promise<Response> {
  let url = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!gifHostAllowed(url)) throw badRequest("That isn’t a GIF Easel can show");
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        headers: { accept: "image/webp,image/gif,image/*;q=0.8" },
        signal: AbortSignal.timeout(15_000),
        cf: { cacheEverything: true, cacheTtl: 86_400 },
      });
    } catch {
      throw new AppError("upstream_failed", "That GIF couldn’t be loaded");
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) break;
      try {
        url = new URL(location, url).toString();
      } catch {
        break;
      }
      continue;
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const length = Number(res.headers.get("content-length") ?? 0);
    if (!res.ok || !res.body || !IMAGE_TYPES.has(type) || length > MAX_MEDIA_BYTES) {
      await res.body?.cancel();
      break;
    }
    return new Response(res.body, {
      status: 200,
      headers: {
        "content-type": type,
        "cache-control": "public, max-age=86400, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin",
      },
    });
  }
  throw notFound("GIF not found");
}
