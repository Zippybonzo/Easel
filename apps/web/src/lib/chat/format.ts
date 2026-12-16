import { ACTIVITIES, ACTIVITY_TOKEN, type ActivityId } from "../activities/registry";
import { CHANNEL_NAME_MAX, type ChatPerson, type ChatRoomKind } from "./types";

/**
 * How a message body names things. Bodies are Markdown-ish text; a mention is a token that
 * survives renames: `<@userId>`, `<@agent:id>` (`easel` is Easel Agent), `<@page:pageId>`,
 * `<#roomId>`, and the room-wide `<!here>` / `<!channel>`. The composer writes tokens, the
 * renderer draws them as chips (a page's title is looked up for each reader, so nobody learns
 * the name of a page they can't open), and the server reads them to decide whom to ping and
 * which agents to wake.
 */
export const MENTION_TOKEN = /<(@agent:|@page:|@|#|!)([A-Za-z0-9_-]{1,40})>/g;

/** A workspace's own emoji, Discord style: `<:name:fileId>`. */
export const CUSTOM_EMOJI_TOKEN = /<:([A-Za-z0-9_+-]{1,32}):([A-Za-z0-9_-]{8,40})>/g;
/** An icon from Easel's icon set, optionally coloured: `<icon:Rocket>`, `<icon:Rocket:blue>`. */
export const ICON_TOKEN = /<icon:([A-Za-z0-9-]{1,48})(?::([a-z]{1,12}))?>/g;
/**
 * A GIF from GIPHY or Tenor: `<gif:480x270:https://media.giphy.com/…>`. The size is the
 * picture's own, so a room can hold its space before it loads and the scroll doesn't jump.
 */
export const GIF_TOKEN = /<gif:(\d{1,5})x(\d{1,5}):(https:\/\/[^\s<>]{1,500})>/g;

/**
 * Where a GIF may come from. Browsers never fetch these themselves (pictures go through
 * `/api/chat/gifs/media`), but the server, the proxy and the renderer all refuse anything else,
 * so a hand-typed token can't make Easel fetch or show an arbitrary URL.
 */
const GIF_HOSTS = new Set([
  "media.giphy.com",
  "media0.giphy.com",
  "media1.giphy.com",
  "media2.giphy.com",
  "media3.giphy.com",
  "media4.giphy.com",
  "i.giphy.com",
  "media.tenor.com",
  "c.tenor.com",
]);

export function gifHostAllowed(url: string): boolean {
  if (!url.startsWith("https://") || url.length > 500) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port &&
    GIF_HOSTS.has(parsed.hostname)
  );
}

/** A GIF's size, kept to what a renderer can sensibly hold space for. */
export const clampGifSize = (n: number): number =>
  Number.isFinite(n) ? Math.min(2000, Math.max(1, Math.round(n))) : 1;

export type GifRef = { url: string; width: number; height: number };

export const gifToken = (gif: GifRef): string =>
  `<gif:${clampGifSize(gif.width)}x${clampGifSize(gif.height)}:${gif.url}>`;

/** Most GIFs one message shows; past that they stay as the word. */
export const GIFS_PER_MESSAGE = 4;

/**
 * What the server keeps of a body's GIFs: one from a host we don't proxy becomes the word "GIF"
 * (not nothing, so a message that was only a GIF isn't left empty and readers can tell something
 * was there), sizes are clamped, and only the first few count.
 */
export function settleGifs(body: string): string {
  let kept = 0;
  return body.replace(GIF_TOKEN, (_m, w: string, h: string, url: string) => {
    if (!gifHostAllowed(url) || kept >= GIFS_PER_MESSAGE) return "GIF";
    kept++;
    return gifToken({ url, width: Number(w), height: Number(h) });
  });
}

/** A body's GIFs in order, and the words around them. */
export function splitGifs(body: string): { text: string; gifs: GifRef[] } {
  const gifs: GifRef[] = [];
  const text = body.replace(GIF_TOKEN, (_m, w: string, h: string, url: string) => {
    gifs.push({ url, width: clampGifSize(Number(w)), height: clampGifSize(Number(h)) });
    return "";
  });
  return { text, gifs };
}

/**
 * A sticker from the workspace's own set: `<sticker:fileId>`. The server only keeps one whose
 * file is a sticker of this workspace, and only one per message; anything else becomes the word
 * "Sticker". It is sent as a message of its own, so it shows large and alone.
 */
export const STICKER_TOKEN = /<sticker:([A-Za-z0-9_-]{8,40})>/g;

export const stickerToken = (fileId: string): string => `<sticker:${fileId}>`;

/** The file ids of a body's stickers, without repeats. */
export function stickerFileIds(body: string): string[] {
  return [...new Set([...body.matchAll(STICKER_TOKEN)].map((m) => m[1]!))];
}

/** What the server keeps of a body's stickers: only a known one, and only the first. */
export function settleStickers(body: string, allowed: Set<string>): string {
  let kept = false;
  return body.replace(STICKER_TOKEN, (_m, fileId: string) => {
    if (kept || !allowed.has(fileId)) return "Sticker";
    kept = true;
    return stickerToken(fileId);
  });
}

/** A body's sticker (at most one shows) and the words around it. */
export function splitStickers(body: string): { text: string; sticker: string | null } {
  let sticker: string | null = null;
  const text = body.replace(STICKER_TOKEN, (_m, fileId: string) => {
    sticker ??= fileId;
    return "";
  });
  return { text, sticker };
}

/**
 * An image uploaded into chat: `<img:1200x800:fileId>`. Like a GIF, the size is the picture's
 * own so the room can hold its space before it loads. The server only keeps one whose file is
 * the author's own upload in this workspace, and notes it (`chat_files`) so the room's readers
 * may open it.
 */
export const IMAGE_TOKEN = /<img:(\d{1,5})x(\d{1,5}):([A-Za-z0-9_-]{8,40})>/g;

/** Most images one message holds; past that they stay as the word. */
export const IMAGES_PER_MESSAGE = 10;

export type ImageRef = { fileId: string; width: number; height: number };

export const imageToken = (image: ImageRef): string =>
  `<img:${clampGifSize(image.width)}x${clampGifSize(image.height)}:${image.fileId}>`;

/** The file ids of a body's images, in order, without repeats. */
export function imageFileIds(body: string): string[] {
  return [...new Set([...body.matchAll(IMAGE_TOKEN)].map((m) => m[3]!))];
}

/**
 * What the server keeps of a body's images: one it may not show (not the author's, not an
 * image, past the limit) becomes the word "Image", so the message isn't left empty.
 */
export function settleImages(body: string, allowed: Set<string>): string {
  const kept = new Set<string>();
  return body.replace(IMAGE_TOKEN, (_m, w: string, h: string, fileId: string) => {
    if (!allowed.has(fileId) || (!kept.has(fileId) && kept.size >= IMAGES_PER_MESSAGE))
      return "Image";
    kept.add(fileId);
    return imageToken({ fileId, width: Number(w), height: Number(h) });
  });
}

/** A body's images in order, and the words around them. */
export function splitImages(body: string): { text: string; images: ImageRef[] } {
  const images: ImageRef[] = [];
  const text = body.replace(IMAGE_TOKEN, (_m, w: string, h: string, fileId: string) => {
    images.push({ fileId, width: clampGifSize(Number(w)), height: clampGifSize(Number(h)) });
    return "";
  });
  return { text, images };
}

/**
 * Activity cards are made by the server only (`<activity:chess:ID>`); a typed one would show
 * someone else's game as the sender's own, so anything typed or edited in loses its brackets.
 */
export const neutraliseActivityTokens = (body: string): string =>
  body.replace(/<(activity:)/g, "‹$1");

export const ICON_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export type Broadcast = "here" | "channel";

/** `<!everyone>` is accepted as Discord's name for `<!channel>`. */
export const broadcastOf = (id: string): Broadcast | null =>
  id === "here" ? "here" : id === "channel" || id === "everyone" ? "channel" : null;

export type BodyMentions = {
  users: string[];
  agents: string[];
  rooms: string[];
  pages: string[];
  /** The widest room-wide ping in the body, if any. */
  broadcast: Broadcast | null;
};

export function parseMentions(body: string): BodyMentions {
  const users = new Set<string>();
  const agents = new Set<string>();
  const rooms = new Set<string>();
  const pages = new Set<string>();
  let broadcast: Broadcast | null = null;
  for (const match of body.matchAll(MENTION_TOKEN)) {
    const [, kind, id] = match;
    if (!id) continue;
    if (kind === "@") users.add(id);
    else if (kind === "@agent:") agents.add(id);
    else if (kind === "@page:") pages.add(id);
    else if (kind === "!") {
      const wide = broadcastOf(id);
      if (wide === "channel" || (wide === "here" && !broadcast)) broadcast = wide;
    } else rooms.add(id);
  }
  return {
    users: [...users],
    agents: [...agents],
    rooms: [...rooms],
    pages: [...pages],
    broadcast,
  };
}

/** A channel name the way Slack and Discord write them: lower case, dashes, no spaces. */
export function channelSlug(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}\-]/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, CHANNEL_NAME_MAX)
    .replace(/-+$/, "");
}

type Names = {
  person?: (id: string) => string | null | undefined;
  agent?: (id: string) => string | null | undefined;
  room?: (id: string) => string | null | undefined;
  page?: (id: string) => string | null | undefined;
};

/** The body as plain words (mentions spelled out, Markdown marks dropped), for previews. */
export function plainBody(
  body: string,
  names: Names = {},
  /** For the search index: spoilers are words too. For previews they stay hidden. */
  opts: { spoilers?: boolean } = {},
): string {
  return body
    .replace(MENTION_TOKEN, (_m, kind: string, id: string) => {
      if (kind === "@") return `@${names.person?.(id) ?? "someone"}`;
      if (kind === "@agent:")
        return `@${names.agent?.(id) ?? (id === "easel" ? "Easel Agent" : "agent")}`;
      if (kind === "@page:") return names.page?.(id) ?? "a page";
      if (kind === "!") return `@${broadcastOf(id) ?? id}`;
      return `#${names.room?.(id) ?? "channel"}`;
    })
    .replace(
      ACTIVITY_TOKEN,
      (_m, id: string) => ` ♟ ${ACTIVITIES[id as ActivityId]?.name ?? "Activity"} `,
    )
    .replace(GIF_TOKEN, " GIF ")
    .replace(IMAGE_TOKEN, " Image ")
    .replace(STICKER_TOKEN, " Sticker ")
    .replace(CUSTOM_EMOJI_TOKEN, ":$1:")
    .replace(ICON_TOKEN, "")
    .replace(/\|\|([^|]+)\|\|/g, opts.spoilers ? "$1" : "(spoiler)")
    .replace(/^(?:#{1,3}|-#|>>>)\s+/gm, "")
    .replace(/```[\w+#.-]*\n?([\s\S]*?)```/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, "$1$2")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function excerpt(body: string, max = 140, names: Names = {}): string {
  const text = plainBody(body, names);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** What a room is called on screen: `#name`, a group's name, or the people in it. */
export function roomLabel(room: {
  kind: ChatRoomKind;
  name: string | null;
  members?: Pick<ChatPerson, "name">[];
}): string {
  if (room.kind === "channel") return room.name ?? "channel";
  if (room.name) return room.name;
  const names = (room.members ?? []).map((m) => m.name.split(/\s+/)[0] ?? m.name);
  if (!names.length) return room.kind === "dm" ? "Just you" : "Group";
  if (room.kind === "dm") return room.members?.[0]?.name ?? names[0]!;
  return names.length > 3
    ? `${names.slice(0, 3).join(", ")} +${names.length - 3}`
    : names.join(", ");
}

/** The key that makes a pair's DM unique: both ids, sorted. A note to self has one id. */
export const dmKey = (a: string, b: string): string => [a, b].sort().join(":");

/** Turns what someone typed into an FTS5 query: every word a quoted prefix, all required. */
export function ftsQuery(input: string): string | null {
  const words = input
    .normalize("NFKC")
    .split(/\s+/)
    .map((w) => w.replace(/["*^():]/g, "").trim())
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (!words.length) return null;
  return words.map((w) => `"${w}"*`).join(" ");
}

/** "Today", "Yesterday", or the date, for the separators between days in a room. */
export function dayLabel(iso: string, now = new Date()): string {
  const day = new Date(iso);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const at = new Date(day);
  at.setHours(0, 0, 0, 0);
  const diff = Math.round((start.getTime() - at.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return day.toLocaleDateString(undefined, {
    weekday: diff < 7 ? "long" : undefined,
    month: "long",
    day: "numeric",
    year: day.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

// Formatters are made once: `toLocale…String` builds a new one per call, and a room draws a
// time (and a full date for its tooltip) for every message each time it opens.
let timeFormat: Intl.DateTimeFormat | null = null;
let fullFormat: Intl.DateTimeFormat | null = null;

export function timeLabel(iso: string): string {
  timeFormat ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  return timeFormat.format(new Date(iso));
}

/** A message's time in full ("Wednesday, 16 December 2026 at 14:05"), for its tooltip. */
export function fullTimeLabel(iso: string): string {
  fullFormat ??= new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
  return fullFormat.format(new Date(iso));
}

const EMOJI_ONLY =
  /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator})*\s*){0,6}$/u;
const PICTURES =
  /<:[A-Za-z0-9_+-]{1,32}:[A-Za-z0-9_-]{8,40}>|<icon:[A-Za-z0-9-]{1,48}(?::[a-z]{1,12})?>/g;

/** Up to six emoji (Unicode or the workspace's own) and nothing else: shown large. */
export function isJumbo(body: string): boolean {
  const text = body.trim();
  if (!text || text.length > 400) return false;
  const pictures = text.match(PICTURES)?.length ?? 0;
  const rest = text.replace(PICTURES, "").replace(/\s+/g, "");
  if (pictures > 6) return false;
  const emoji = rest.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
  return pictures + emoji > 0 && pictures + emoji <= 6 && EMOJI_ONLY.test(rest);
}
