import { AppError, badRequest } from "@/lib/errors";
import { edgeGetJson, edgePutJson } from "./cache/edge";
import { env } from "./cf";

const API = "https://api.unsplash.com";
const PAGE_SIZE = 24;
const CACHE_TTL_SECONDS = 3600;
const MAX_QUERY_LENGTH = 100;
const PHOTO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const IXID = /^[A-Za-z0-9_-]{1,200}$/;
const UTM = { utm_source: "easel", utm_medium: "referral" };

export type UnsplashPhoto = {
  id: string;
  alt: string;
  color: string;
  width: number;
  height: number;
  thumb: string;
  cover: string;
  ixid: string | null;
  author: { name: string; url: string };
};

export type UnsplashPage = { photos: UnsplashPhoto[]; hasMore: boolean };

type RawPhoto = {
  id: string;
  alt_description?: string | null;
  description?: string | null;
  color?: string | null;
  width: number;
  height: number;
  urls: { raw: string };
  links?: { download_location?: string };
  user: { name: string; links: { html: string } };
};

const withParams = (base: string, params: Record<string, string>): string => {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
};

const ixidOf = (photo: RawPhoto): string | null => {
  for (const source of [photo.links?.download_location, photo.urls.raw]) {
    if (!source) continue;
    try {
      const ixid = new URL(source).searchParams.get("ixid");
      if (ixid && IXID.test(ixid)) return ixid;
    } catch {}
  }
  return null;
};

const trimPhoto = (photo: RawPhoto): UnsplashPhoto => ({
  id: photo.id,
  alt: photo.alt_description ?? photo.description ?? "",
  color: photo.color ?? "#e5e5e5",
  width: photo.width,
  height: photo.height,
  thumb: withParams(photo.urls.raw, { w: "400", h: "260", fit: "crop", q: "70", auto: "format" }),
  cover: withParams(photo.urls.raw, { w: "2400", fit: "max", q: "80", auto: "format" }),
  ixid: ixidOf(photo),
  author: { name: photo.user.name, url: withParams(photo.user.links.html, UTM) },
});

const normalizeQuery = (query: string): string =>
  query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);

function accessKey(): string {
  const key = env().UNSPLASH_ACCESS_KEY;
  if (!key)
    throw new AppError(
      "unsplash_not_configured",
      "Unsplash isn't set up yet. Add an UNSPLASH_ACCESS_KEY secret to enable it.",
    );
  return key;
}

async function unsplashFetch(path: string, key: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Client-ID ${key}`, "Accept-Version": "v1" },
    });
  } catch {
    throw new AppError("upstream_failed", "Unsplash could not be reached. Try again in a moment.");
  }
  if (res.status === 401) {
    await res.body?.cancel();
    throw new AppError(
      "upstream_failed",
      "Unsplash rejected the access key. Check the UNSPLASH_ACCESS_KEY secret.",
    );
  }
  if (res.status === 403 || res.status === 429) {
    await res.body?.cancel();
    throw new AppError(
      "unsplash_rate_limited",
      "Unsplash is getting too many requests right now. Try again in a little while.",
    );
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new AppError("upstream_failed", "Unsplash returned an error. Try again in a moment.");
  }
  return res;
}

export async function searchUnsplash(query: string, page: number): Promise<UnsplashPage> {
  const key = accessKey();
  const q = normalizeQuery(query);
  const cacheKey = `unsplash:v1:${q}:${page}`;

  const cached = await edgeGetJson<UnsplashPage>(cacheKey);
  if (cached) return cached;

  const path = q
    ? `/search/photos?${new URLSearchParams({
        query: q,
        per_page: String(PAGE_SIZE),
        page: String(page),
        orientation: "landscape",
        content_filter: "high",
      })}`
    : `/photos?${new URLSearchParams({
        order_by: "popular",
        per_page: String(PAGE_SIZE),
        page: String(page),
      })}`;

  const res = await unsplashFetch(path, key);
  let body: any;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const raw: unknown = q ? body?.results : body;
  if (!Array.isArray(raw))
    throw new AppError("upstream_failed", "Unsplash sent an unreadable response.");

  const photos = (raw as RawPhoto[]).map(trimPhoto);
  const result: UnsplashPage = {
    photos,
    hasMore: q ? page < Number(body.total_pages) : photos.length === PAGE_SIZE,
  };

  await edgePutJson(cacheKey, result, CACHE_TTL_SECONDS);
  return result;
}

export async function trackUnsplashDownload(id: string, ixid?: string | null): Promise<void> {
  if (!PHOTO_ID.test(id)) throw badRequest("Invalid photo id");
  if (ixid && !IXID.test(ixid)) throw badRequest("Invalid photo id");
  const query = ixid ? `?${new URLSearchParams({ ixid })}` : "";
  const res = await unsplashFetch(`/photos/${id}/download${query}`, accessKey());
  await res.body?.cancel();
}
