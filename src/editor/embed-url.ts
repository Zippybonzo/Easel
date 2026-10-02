import { httpUrl, isEmbeddable } from "@/lib/urls";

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
  | "google"
  | "googleDocs"
  | "googleSheets"
  | "googleSlides"
  | "googleCalendar"
  | "whimsical"
  | "framer"
  | "invision"
  | "abstract"
  | "typeform"
  | "tally"
  | "replit"
  | "gist"
  | "appleMusic"
  | "excalidraw"
  | "lucidchart"
  | "airtable"
  | "calendly"
  | "widget";

type ProviderSpec = {
  name: string;
  hosts: string[];
  suffixes?: string[];
  path?: RegExp;
  height: number;
  hint: string;
  keywords: string[];
  native?: true;
  embed?: (url: URL) => string | null;
};

const segments = (url: URL) => url.pathname.split("/").filter(Boolean);

function withParams(url: URL, params: Record<string, string>): string {
  const next = new URL(url.href);
  for (const [key, value] of Object.entries(params))
    if (!next.searchParams.has(key)) next.searchParams.set(key, value);
  return next.href;
}

function seconds(raw: string | null): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!match || !match[0]) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

function youtubeEmbed(url: URL): string | null {
  const host = hostOf(url);
  const parts = segments(url);
  const list = url.searchParams.get("list");
  let id: string | null = null;
  if (host === "youtu.be") id = parts[0] ?? null;
  else if (["embed", "shorts", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
  else id = url.searchParams.get("v");
  const params = new URLSearchParams();
  const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start"));
  if (start) params.set("start", String(start));
  if (id === "videoseries" || (!id && list && parts[0] === "playlist")) {
    if (!list) return null;
    params.set("list", list);
    return `https://www.youtube.com/embed/videoseries?${params.toString()}`;
  }
  if (!id || !/^[\w-]+$/.test(id)) return null;
  if (list) params.set("list", list);
  const query = params.toString();
  return `https://www.youtube.com/embed/${id}${query ? `?${query}` : ""}`;
}

function vimeoEmbed(url: URL): string | null {
  if (hostOf(url) === "player.vimeo.com") return url.href;
  const parts = segments(url);
  const index = parts.findIndex((part) => /^\d+$/.test(part));
  if (index === -1) return null;
  const hash = parts[index + 1] && /^[0-9a-f]+$/i.test(parts[index + 1]!) ? parts[index + 1] : null;
  return `https://player.vimeo.com/video/${parts[index]}${hash ? `?h=${hash}` : ""}`;
}

function googleFile(kind: "document" | "spreadsheets" | "presentation") {
  return (url: URL): string | null => {
    const parts = segments(url);
    if (parts[0] !== kind) return null;
    if (parts[1] === "d" && parts[2] === "e" && parts[3]) {
      const base = `https://docs.google.com/${kind}/d/e/${parts[3]}`;
      return kind === "presentation"
        ? `${base}/embed?start=false&loop=false`
        : `${base}/pubhtml?widget=true&headers=false`;
    }
    if (parts[1] !== "d" || !parts[2]) return null;
    const base = `https://docs.google.com/${kind}/d/${parts[2]}`;
    return kind === "presentation" ? `${base}/embed?start=false&loop=false` : `${base}/preview`;
  };
}

function driveEmbed(url: URL): string | null {
  const parts = segments(url);
  if (hostOf(url) === "docs.google.com") {
    if (parts[0] === "forms") return withParams(url, { embedded: "true" });
    return url.href;
  }
  if (parts[0] === "file" && parts[1] === "d" && parts[2])
    return `https://drive.google.com/file/d/${parts[2]}/preview`;
  const folder = parts[0] === "drive" ? parts.indexOf("folders") : -1;
  if (folder !== -1 && parts[folder + 1])
    return `https://drive.google.com/embeddedfolderview?id=${parts[folder + 1]}#grid`;
  const id = url.searchParams.get("id");
  if (id && /^[\w-]+$/.test(id)) return `https://drive.google.com/file/d/${id}/preview`;
  return null;
}

function calendarEmbed(url: URL): string | null {
  if (url.pathname.startsWith("/calendar/embed")) return url.href;
  const cid = url.searchParams.get("cid");
  let src = url.searchParams.get("src");
  if (!src && cid) {
    try {
      src = atob(cid.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      src = cid;
    }
  }
  return src ? `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(src)}` : null;
}

function spotifyEmbed(url: URL): string | null {
  const parts = segments(url).filter((part) => !part.startsWith("intl-"));
  if (parts[0] === "embed") return url.href;
  const [kind, id] = parts;
  if (!kind || !id || !["track", "album", "playlist", "episode", "show", "artist"].includes(kind))
    return null;
  return `https://open.spotify.com/embed/${kind}/${id}`;
}

const PROVIDERS: Record<EmbedProvider, ProviderSpec> = {
  youtube: {
    name: "YouTube",
    hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com"],
    height: 400,
    hint: "Embed a YouTube video or playlist.",
    keywords: ["video", "yt"],
    embed: youtubeEmbed,
  },
  vimeo: {
    name: "Vimeo",
    hosts: ["vimeo.com", "player.vimeo.com"],
    height: 400,
    hint: "Embed a Vimeo video.",
    keywords: ["video"],
    embed: vimeoEmbed,
  },
  loom: {
    name: "Loom",
    hosts: ["loom.com"],
    height: 400,
    hint: "Embed a Loom recording.",
    keywords: ["video", "recording", "screen"],
    embed: (url) => {
      const parts = segments(url);
      if (parts[0] === "embed") return url.href;
      return parts[0] === "share" && parts[1] ? `https://www.loom.com/embed/${parts[1]}` : null;
    },
  },
  figma: {
    name: "Figma",
    hosts: ["figma.com"],
    height: 450,
    hint: "Embed a Figma file, prototype or board.",
    keywords: ["design", "prototype", "figjam"],
    embed: (url) =>
      url.pathname.startsWith("/embed")
        ? url.href
        : `https://www.figma.com/embed?embed_host=easel&url=${encodeURIComponent(url.href)}`,
  },
  maps: {
    name: "Google Maps",
    hosts: ["google.com", "maps.google.com"],
    path: /^\/maps/,
    height: 400,
    hint: "Embed a place or area from Google Maps.",
    keywords: ["map", "location", "place", "directions"],
    embed: mapsEmbed,
  },
  codepen: {
    name: "CodePen",
    hosts: ["codepen.io"],
    height: 400,
    hint: "Embed a CodePen pen.",
    keywords: ["code", "pen", "demo"],
    embed: (url) =>
      url.pathname.includes("/pen/")
        ? `https://codepen.io${url.pathname.replace("/pen/", "/embed/")}`
        : url.href,
  },
  spotify: {
    name: "Spotify",
    hosts: ["open.spotify.com"],
    height: 352,
    hint: "Embed a Spotify track, album or playlist.",
    keywords: ["music", "song", "playlist", "podcast"],
    embed: spotifyEmbed,
  },
  twitter: {
    name: "X (Twitter)",
    hosts: ["twitter.com", "x.com", "platform.twitter.com"],
    height: 520,
    hint: "Embed a post from X.",
    keywords: ["tweet", "x", "post"],
    embed: (url) => {
      if (hostOf(url) === "platform.twitter.com") return url.href;
      const status = /\/status(?:es)?\/(\d+)/.exec(url.pathname);
      return status ? `https://platform.twitter.com/embed/Tweet.html?id=${status[1]}` : null;
    },
  },
  miro: {
    name: "Miro",
    hosts: ["miro.com"],
    height: 450,
    hint: "Embed a Miro board.",
    keywords: ["whiteboard", "board"],
    embed: (url) => {
      const board = /^\/app\/(?:board|live-embed)\/([^/]+)/.exec(url.pathname);
      return board ? `https://miro.com/app/live-embed/${board[1]}/` : null;
    },
  },
  soundcloud: {
    name: "SoundCloud",
    hosts: ["soundcloud.com", "w.soundcloud.com"],
    height: 166,
    hint: "Embed a SoundCloud track or playlist.",
    keywords: ["music", "audio", "podcast"],
    embed: (url) =>
      hostOf(url) === "w.soundcloud.com"
        ? url.href
        : `https://w.soundcloud.com/player/?url=${encodeURIComponent(url.href)}`,
  },
  google: {
    name: "Google Drive",
    hosts: ["drive.google.com", "docs.google.com"],
    height: 480,
    hint: "Embed a file or folder from Google Drive.",
    keywords: ["drive", "gdrive", "forms", "file"],
    embed: driveEmbed,
  },
  googleDocs: {
    name: "Google Docs",
    hosts: ["docs.google.com"],
    path: /^\/document\//,
    height: 560,
    hint: "Embed a Google Doc.",
    keywords: ["doc", "gdoc", "document"],
    embed: googleFile("document"),
  },
  googleSheets: {
    name: "Google Sheets",
    hosts: ["docs.google.com"],
    path: /^\/spreadsheets\//,
    height: 480,
    hint: "Embed a Google Sheet.",
    keywords: ["sheet", "spreadsheet", "gsheet"],
    embed: googleFile("spreadsheets"),
  },
  googleSlides: {
    name: "Google Slides",
    hosts: ["docs.google.com"],
    path: /^\/presentation\//,
    height: 420,
    hint: "Embed a Google Slides deck.",
    keywords: ["slides", "presentation", "deck"],
    embed: googleFile("presentation"),
  },
  googleCalendar: {
    name: "Google Calendar",
    hosts: ["calendar.google.com"],
    height: 520,
    hint: "Embed a shared Google Calendar.",
    keywords: ["calendar", "gcal", "schedule"],
    embed: calendarEmbed,
  },
  whimsical: {
    name: "Whimsical",
    hosts: ["whimsical.com"],
    height: 450,
    hint: "Embed a Whimsical board or flowchart.",
    keywords: ["flowchart", "wireframe", "diagram"],
    embed: (url) => {
      const parts = segments(url);
      if (parts[0] === "embed") return url.href;
      const slug = parts[parts.length - 1];
      const id = slug?.split("-").pop();
      return id ? `https://whimsical.com/embed/${id}` : null;
    },
  },
  framer: {
    name: "Framer",
    hosts: ["framer.com"],
    suffixes: [".framer.website", ".framer.app", ".framer.ai", ".framer.photos"],
    height: 450,
    hint: "Embed a Framer site or prototype.",
    keywords: ["prototype", "site"],
  },
  invision: {
    name: "InVision",
    hosts: ["invisionapp.com", "invis.io"],
    suffixes: [".invisionapp.com"],
    height: 450,
    hint: "Embed an InVision prototype.",
    keywords: ["prototype", "design"],
  },
  abstract: {
    name: "Abstract",
    hosts: ["app.abstract.com", "share.goabstract.com"],
    height: 450,
    hint: "Embed an Abstract design share.",
    keywords: ["design", "sketch"],
    embed: (url) => {
      const share = /^\/share\/([\w-]+)/.exec(url.pathname);
      if (hostOf(url) === "share.goabstract.com")
        return `https://app.abstract.com/embed/${segments(url)[0] ?? ""}`;
      return share ? `https://app.abstract.com/embed/${share[1]}` : url.href;
    },
  },
  typeform: {
    name: "Typeform",
    hosts: ["typeform.com"],
    suffixes: [".typeform.com"],
    height: 500,
    hint: "Embed a Typeform survey.",
    keywords: ["form", "survey", "quiz"],
    embed: (url) => withParams(url, { "typeform-embed": "embed-widget" }),
  },
  tally: {
    name: "Tally",
    hosts: ["tally.so"],
    height: 500,
    hint: "Embed a Tally form.",
    keywords: ["form", "survey"],
    embed: (url) => {
      const parts = segments(url);
      const id = parts[0] === "r" || parts[0] === "embed" ? parts[1] : null;
      return id
        ? `https://tally.so/embed/${id}?alignLeft=1&hideTitle=0&transparentBackground=1&dynamicHeight=1`
        : null;
    },
  },
  replit: {
    name: "Replit",
    hosts: ["replit.com", "repl.it"],
    suffixes: [".repl.co"],
    height: 480,
    hint: "Embed a Replit project.",
    keywords: ["repl", "code", "ide"],
    embed: (url) => withParams(url, { embed: "true" }),
  },
  gist: {
    name: "GitHub Gist",
    hosts: ["gist.github.com"],
    height: 320,
    hint: "Show a GitHub Gist with highlighting.",
    keywords: ["github", "code", "snippet"],
    native: true,
    embed: (url) => {
      const id = gistId(url.href);
      return id ? `https://gist.github.com/${id}` : null;
    },
  },
  appleMusic: {
    name: "Apple Music",
    hosts: ["music.apple.com", "embed.music.apple.com"],
    height: 450,
    hint: "Embed a song, album or playlist from Apple Music.",
    keywords: ["music", "song", "itunes"],
    embed: (url) => `https://embed.music.apple.com${url.pathname}${url.search}`,
  },
  excalidraw: {
    name: "Excalidraw",
    hosts: ["excalidraw.com", "link.excalidraw.com"],
    height: 450,
    hint: "Embed an Excalidraw drawing.",
    keywords: ["drawing", "sketch", "whiteboard", "diagram"],
  },
  lucidchart: {
    name: "Lucidchart",
    hosts: ["lucid.app", "lucidchart.com"],
    height: 450,
    hint: "Embed a Lucidchart diagram.",
    keywords: ["diagram", "flowchart", "lucid"],
    embed: (url) => {
      const doc = /^\/lucidchart\/([\w-]+)/.exec(url.pathname);
      return doc ? `https://lucid.app/documents/embedded/${doc[1]}` : url.href;
    },
  },
  airtable: {
    name: "Airtable",
    hosts: ["airtable.com"],
    height: 500,
    hint: "Embed a shared Airtable view.",
    keywords: ["base", "spreadsheet", "table"],
    embed: (url) =>
      url.pathname.startsWith("/embed/")
        ? url.href
        : `https://airtable.com/embed${url.pathname}${url.search}`,
  },
  calendly: {
    name: "Calendly",
    hosts: ["calendly.com"],
    height: 660,
    hint: "Embed a Calendly booking page.",
    keywords: ["booking", "schedule", "meeting"],
    embed: (url) => withParams(url, { embed_type: "Inline", hide_gdpr_banner: "1" }),
  },
  widget: {
    name: "Widget",
    hosts: ["indify.co", "apption.co", "widgetbox.app", "timeanddate.com"],
    suffixes: [".indify.co", ".timeanddate.com"],
    height: 200,
    hint: "Clocks, weather and more from indify, Apption and other widget sites.",
    keywords: ["clock", "weather", "dashboard", "hub", "indify", "countdown", "quote"],
  },
};

export const EMBED_PROVIDERS: Readonly<Record<EmbedProvider, Readonly<ProviderSpec>>> = PROVIDERS;

export const EMBED_PROVIDER_IDS = Object.keys(PROVIDERS) as EmbedProvider[];

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^(www|m)\./, "");

const BY_PATH: EmbedProvider[] = ["maps", "googleDocs", "googleSheets", "googleSlides"];

export function singlePastedUrl(text: string | null | undefined): string | null {
  const value = (text ?? "").trim();
  if (!value || /\s/.test(value) || value.length > 2048) return null;
  return httpUrl(value);
}

const hostMatches = (host: string, spec: ProviderSpec) =>
  spec.hosts.includes(host) || (spec.suffixes ?? []).some((suffix) => host.endsWith(suffix));

export function providerOf(raw: string): EmbedProvider | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = hostOf(url);
  for (const id of BY_PATH) {
    const spec = PROVIDERS[id];
    if (hostMatches(host, spec) && spec.path!.test(url.pathname)) return id;
  }
  if (host === "google.com") return null;
  for (const id of EMBED_PROVIDER_IDS) {
    const spec = PROVIDERS[id];
    if (!spec.path && hostMatches(host, spec)) return id;
  }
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

function parsed(raw: string): URL | null {
  const href = httpUrl(raw);
  if (!href) return null;
  const url = new URL(href);
  if (url.protocol === "http:") url.protocol = "https:";
  return url;
}

export function embedSource(raw: string): string | null {
  const url = parsed(raw);
  if (!url) return null;
  const provider = providerOf(url.href);
  if (provider && PROVIDERS[provider].native) return null;
  const transform = provider ? PROVIDERS[provider].embed : undefined;
  const src = transform ? transform(url) : url.href;
  if (!src || !isEmbeddable(src)) return null;
  return src;
}

export function canEmbed(raw: string, appOrigin?: string): boolean {
  const url = parsed(raw);
  if (!url || (appOrigin && url.origin === appOrigin)) return false;
  const provider = providerOf(url.href);
  if (provider && PROVIDERS[provider].native) return !!PROVIDERS[provider].embed?.(url);
  return !!embedSource(url.href);
}

export const isSameOrigin = (src: string, appOrigin: string): boolean => {
  try {
    return new URL(src).origin === appOrigin;
  } catch {
    return false;
  }
};

export const EMBED_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation";

export const EMBED_ALLOW =
  "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture; web-share";

export function embedHeight(raw: string, provider?: string | null): number {
  const id = (provider || providerOf(raw)) as EmbedProvider | null;
  if (id === "spotify") return /\/(track|episode)\//.test(raw) ? 152 : 352;
  if (id === "soundcloud") return /\/sets\//.test(raw) ? 450 : 166;
  if (id === "appleMusic") return /[?&]i=|\/song\//.test(raw) ? 175 : 450;
  return id ? PROVIDERS[id].height : 420;
}

export function gistId(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (hostOf(url) !== "gist.github.com") return null;
    const parts = segments(url);
    const id = parts.length >= 2 ? parts[1] : parts[0];
    const user = parts.length >= 2 ? parts[0] : null;
    if (!id || !/^[0-9a-f]{5,64}$/i.test(id.replace(/\.js$/, ""))) return null;
    const clean = id.replace(/\.js$/, "");
    return user && /^[\w-]+$/.test(user) ? `${user}/${clean}` : clean;
  } catch {
    return null;
  }
}

export function internalPageId(raw: string, origin: string): string | null {
  const href = httpUrl(raw);
  if (!href) return null;
  const url = new URL(href);
  if (url.origin !== origin) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const candidate = parts[0] === "w" ? parts[2] : parts[0];
  return candidate && ULID.test(candidate) ? candidate : null;
}

export function matchesProvider(raw: string, provider: string): boolean {
  if (!provider) return true;
  if (provider === "widget") return true;
  return providerOf(raw) === provider;
}

export function providerName(provider: string | null | undefined): string {
  return provider && provider in PROVIDERS ? PROVIDERS[provider as EmbedProvider].name : "Embed";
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

export function linkHost(raw: string): string {
  try {
    return hostOf(new URL(raw));
  } catch {
    return raw;
  }
}
