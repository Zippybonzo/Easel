import { httpUrl, isEmbeddable, normaliseEmbedUrl } from "@/lib/urls";

export type EmbedProvider =
  | "youtube"
  | "vimeo"
  | "loom"
  | "figma"
  | "maps"
  | "codepen"
  | "spotify"
  | "twitter"
  | "miro"
  | "soundcloud"
  | "google";

export const EMBED_PROVIDERS: Record<EmbedProvider, { name: string; hosts: string[] }> = {
  youtube: { name: "YouTube", hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"] },
  vimeo: { name: "Vimeo", hosts: ["vimeo.com", "player.vimeo.com"] },
  loom: { name: "Loom", hosts: ["loom.com"] },
  figma: { name: "Figma", hosts: ["figma.com"] },
  maps: { name: "Google Maps", hosts: ["google.com", "maps.google.com"] },
  codepen: { name: "CodePen", hosts: ["codepen.io"] },
  spotify: { name: "Spotify", hosts: ["open.spotify.com"] },
  twitter: { name: "X (Twitter)", hosts: ["twitter.com", "x.com", "platform.twitter.com"] },
  miro: { name: "Miro", hosts: ["miro.com"] },
  soundcloud: { name: "SoundCloud", hosts: ["soundcloud.com", "w.soundcloud.com"] },
  google: { name: "Google Drive", hosts: ["docs.google.com"] },
};

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^(www|m)\./, "");

export function singlePastedUrl(text: string | null | undefined): string | null {
  const value = (text ?? "").trim();
  if (!value || /\s/.test(value) || value.length > 2048) return null;
  return httpUrl(value);
}

export function providerOf(raw: string): EmbedProvider | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = hostOf(url);
  if ((host === "google.com" || host === "maps.google.com") && url.pathname.startsWith("/maps"))
    return "maps";
  if (host === "google.com") return null;
  for (const [id, meta] of Object.entries(EMBED_PROVIDERS) as [
    EmbedProvider,
    (typeof EMBED_PROVIDERS)[EmbedProvider],
  ][])
    if (id !== "maps" && meta.hosts.includes(host)) return id;
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/%(?![0-9a-f]{2})/gi, "%25"));
  } catch {
    return value;
  }
}

function mapsEmbed(url: URL): string | null {
  const path = url.pathname;
  if (path.startsWith("/maps/embed")) return `https://www.google.com${path}${url.search}`;
  const place = /^\/maps\/(?:place|search)\/([^/]+)/.exec(path);
  const at = /\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/.exec(path);
  const q = url.searchParams.get("q") ?? url.searchParams.get("query");
  const query = place ? safeDecode(place[1]!.replace(/\+/g, " ")) : q;
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  else if (at) params.set("q", `${at[1]},${at[2]}`);
  else return null;
  if (at?.[3]) params.set("z", String(Math.round(Number(at[3]))));
  params.set("output", "embed");
  return `https://www.google.com/maps?${params.toString()}`;
}

export function embedSource(raw: string): string | null {
  const href = httpUrl(raw);
  if (!href) return null;
  const url = new URL(href);
  const src = providerOf(href) === "maps" ? mapsEmbed(url) : normaliseEmbedUrl(href);
  if (!src || !isEmbeddable(src)) return null;
  const parsed = new URL(src);
  if (parsed.hostname === "www.google.com" && !parsed.pathname.startsWith("/maps")) return null;
  return src;
}

export function internalPageId(raw: string, origin: string): string | null {
  const href = httpUrl(raw);
  if (!href) return null;
  const url = new URL(href);
  if (url.origin !== origin) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const candidate = segments[0] === "w" ? segments[2] : segments[0];
  return candidate && ULID.test(candidate) ? candidate : null;
}

export function matchesProvider(raw: string, provider: string): boolean {
  if (!provider) return true;
  return providerOf(raw) === provider;
}

export function linkLabel(raw: string): string {
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/$/, "");
    return `${hostOf(url)}${path.length > 1 ? path : ""}`;
  } catch {
    return raw;
  }
}
