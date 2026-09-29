export const EMBED_ORIGINS = [
  "https://www.youtube.com",
  "https://player.vimeo.com",
  "https://www.figma.com",
  "https://codepen.io",
  "https://www.google.com",
  "https://open.spotify.com",
  "https://platform.twitter.com",
  "https://www.loom.com",
  "https://miro.com",
  "https://w.soundcloud.com",
  "https://docs.google.com",
];

export const FRAME_ALLOWLIST = [...EMBED_ORIGINS, "https://challenges.cloudflare.com"];

const FILE_URL = /\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})/g;

export const fileIdsInText = (text: string): string[] =>
  [...text.matchAll(FILE_URL)].map((match) => match[1]!);

export function httpUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function isEmbeddable(src: string): boolean {
  try {
    const url = new URL(src);
    return url.protocol === "https:" && !url.port && EMBED_ORIGINS.includes(url.origin);
  } catch {
    return false;
  }
}

export function normaliseEmbedUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^(www|m)\./, "");
    const status = url.pathname.match(/\/status\/(\d+)/);
    const board = url.pathname.match(/^\/app\/board\/([^/]+)/);
    if (host === "youtube.com" && url.searchParams.get("v"))
      return `https://www.youtube.com/embed/${encodeURIComponent(url.searchParams.get("v")!)}`;
    if (host === "youtu.be") return `https://www.youtube.com/embed${url.pathname}`;
    if (host === "youtube.com" && /^\/(embed|shorts)\//.test(url.pathname))
      return `https://www.youtube.com/embed/${url.pathname.split("/")[2]}`;
    if (host === "vimeo.com" && /^\/\d+$/.test(url.pathname))
      return `https://player.vimeo.com/video${url.pathname}`;
    if (host === "figma.com" && !url.pathname.startsWith("/embed"))
      return `https://www.figma.com/embed?embed_host=easel&url=${encodeURIComponent(raw)}`;
    if (host === "open.spotify.com" && !url.pathname.startsWith("/embed/"))
      return `https://open.spotify.com/embed${url.pathname}`;
    if (host === "loom.com" && url.pathname.startsWith("/share/"))
      return `https://www.loom.com/embed/${url.pathname.slice("/share/".length)}`;
    if (host === "codepen.io" && url.pathname.includes("/pen/"))
      return `https://codepen.io${url.pathname.replace("/pen/", "/embed/")}`;
    if (host === "soundcloud.com")
      return `https://w.soundcloud.com/player/?url=${encodeURIComponent(raw)}`;
    if ((host === "twitter.com" || host === "x.com") && status)
      return `https://platform.twitter.com/embed/Tweet.html?id=${status[1]}`;
    if (host === "miro.com" && board) return `https://miro.com/app/live-embed/${board[1]}/`;
    return url.href;
  } catch {
    return raw;
  }
}
