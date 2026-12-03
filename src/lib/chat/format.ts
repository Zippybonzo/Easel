import { CHANNEL_NAME_MAX, type ChatPerson, type ChatRoomKind } from "./types";

/**
 * How a message body names things. Bodies are Markdown-ish text; a mention is a token that
 * survives renames: `<@userId>`, `<@agent:id>` (`easel` is Easel Agent) and `<#roomId>`.
 * The composer writes tokens, the renderer draws them as chips, and the server reads them to
 * decide whom to ping and which agents to wake.
 */
export const MENTION_TOKEN = /<(@agent:|@|#)([A-Za-z0-9_-]{1,40})>/g;

export type BodyMentions = { users: string[]; agents: string[]; rooms: string[] };

export function parseMentions(body: string): BodyMentions {
  const users = new Set<string>();
  const agents = new Set<string>();
  const rooms = new Set<string>();
  for (const match of body.matchAll(MENTION_TOKEN)) {
    const [, kind, id] = match;
    if (!id) continue;
    if (kind === "@") users.add(id);
    else if (kind === "@agent:") agents.add(id);
    else rooms.add(id);
  }
  return { users: [...users], agents: [...agents], rooms: [...rooms] };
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
};

/** The body as plain words (mentions spelled out, Markdown marks dropped), for previews. */
export function plainBody(body: string, names: Names = {}): string {
  return body
    .replace(MENTION_TOKEN, (_m, kind: string, id: string) => {
      if (kind === "@") return `@${names.person?.(id) ?? "someone"}`;
      if (kind === "@agent:")
        return `@${names.agent?.(id) ?? (id === "easel" ? "Easel Agent" : "agent")}`;
      return `#${names.room?.(id) ?? "channel"}`;
    })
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

export const timeLabel = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
