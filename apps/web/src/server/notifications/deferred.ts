/**
 * Pure rules for notifications that wait a moment before they go out, so a misclick that is
 * undone straight away never reaches anyone: being assigned in a person property, and being
 * @-mentioned in a page body. The database-backed half lives in `./people.ts`.
 */

/** An assignment waits this long; the job sends only if the person is still assigned. */
export const ASSIGN_DELAY_SECONDS = 30;
/** A page mention waits this long; the job sends only if the mention is still in the page. */
export const MENTION_DELAY_SECONDS = 60;
/** Repeat mentions of one person by one person on one page within this window are dropped. */
export const MENTION_REPEAT_WINDOW_MS = 10 * 60_000;
/** Assigning the same person to the same row again within this window sends nothing new. */
export const ASSIGN_REPEAT_WINDOW_MS = 5 * 60_000;
/** A share waits this long, so "Shared with Kit · Undo" leaves Kit's inbox untouched. */
export const SHARE_DELAY_SECONDS = 30;
/** Sharing the same page with the same person again within this window sends nothing new. */
export const SHARE_REPEAT_WINDOW_MS = 5 * 60_000;
/** Asking again for the same page reaches each approver at most this often. */
export const ACCESS_REQUEST_REPEAT_WINDOW_MS = 24 * 60 * 60_000;

type PersonProperty = { id: string; type: string; name?: string; config?: Record<string, any> };

const personIds = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string" && !!v)
    : typeof value === "string" && value
      ? [value]
      : [];

/** Whether a stored person value (a list of user ids) holds `userId`. */
export function holdsPerson(value: unknown, userId: string): boolean {
  if (typeof value === "string") {
    try {
      return holdsPerson(JSON.parse(value), userId);
    } catch {
      return value === userId;
    }
  }
  return personIds(value).includes(userId);
}

/**
 * People newly added to a row's person properties by `actorId`, with the properties they were
 * added to. The actor never notifies themself, and a property whose "Notify on assign" is off
 * notifies nobody.
 */
export function addedAssignees(
  props: Iterable<PersonProperty>,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  actorId: string | null,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const prop of props) {
    if (prop.type !== "person" || !(prop.id in after)) continue;
    if (prop.config?.notifyOnAssign === false) continue;
    const had = new Set(personIds(before[prop.id]));
    for (const userId of new Set(personIds(after[prop.id]))) {
      if (had.has(userId) || userId === actorId) continue;
      const list = out.get(userId) ?? [];
      list.push(prop.id);
      out.set(userId, list);
    }
  }
  return out;
}

const mentionsUser = (node: unknown, userId: string): boolean => {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((n) => mentionsUser(n, userId));
  const n = node as { type?: unknown; props?: any; content?: unknown; rows?: unknown };
  if (n.type === "mention" && n.props?.kind === "user" && n.props?.id === userId) return true;
  // Inline content, links, and table rows and cells all keep their runs under these keys.
  for (const key of ["content", "rows", "cells"] as const)
    if (key in n && mentionsUser((n as any)[key], userId)) return true;
  return false;
};

const blockText = (content: unknown): string => {
  if (!content) return "";
  if (Array.isArray(content)) return content.map(blockText).join("");
  if (typeof content !== "object") return "";
  const n = content as { type?: string; text?: unknown; props?: any; content?: unknown };
  if (n.type === "text") return String(n.text ?? "");
  if (n.type === "mention")
    return n.props?.kind === "user" ? `@${n.props?.label ?? ""}` : String(n.props?.label ?? "");
  if (n.content) return blockText(n.content);
  const rows = (n as any).rows;
  if (Array.isArray(rows)) return rows.map((r: any) => blockText(r?.cells)).join(" ");
  return "";
};

/**
 * Where a page's stored blocks still mention `userId`: the block it was typed in when that
 * still holds it, otherwise the first block that does (the paragraph may have been split or
 * moved since). Null when the mention is gone.
 */
export function findMention(
  blocks: unknown,
  userId: string,
  preferBlockId?: string | null,
): { blockId: string; text: string } | null {
  type Hit = { blockId: string; text: string };
  const found: { first: Hit | null; preferred: Hit | null } = { first: null, preferred: null };
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const block of list) {
      if (found.preferred) return;
      if (!block || typeof block !== "object") continue;
      const b = block as { id?: unknown; content?: unknown; children?: unknown };
      if (typeof b.id === "string" && mentionsUser(b.content, userId)) {
        const hit = { blockId: b.id, text: blockText(b.content).replace(/\s+/g, " ").trim() };
        if (b.id === preferBlockId) found.preferred = hit;
        else found.first ??= hit;
      }
      walk(b.children);
    }
  };
  walk(blocks);
  return found.preferred ?? found.first;
}

/** Everyone @-mentioned anywhere in a page's blocks, nested blocks and table cells included. */
export function mentionedUserIds(blocks: unknown): string[] {
  const out = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n);
      return;
    }
    const n = node as Record<string, any>;
    if (n.type === "mention" && n.props?.kind === "user" && typeof n.props?.id === "string")
      out.add(n.props.id);
    for (const key of ["content", "children", "rows", "cells"]) if (key in n) walk(n[key]);
  };
  walk(blocks);
  return [...out];
}

export const mentionRepeatKey = (pageId: string, actorId: string, userId: string) =>
  `page-mention:${pageId}:${actorId}:${userId}`;

export const assignRepeatKey = (pageId: string, actorId: string, userId: string) =>
  `assigned:${pageId}:${actorId}:${userId}`;

export const shareRepeatKey = (pageId: string, actorId: string, userId: string) =>
  `page-shared:${pageId}:${actorId}:${userId}`;

export const accessRequestRepeatKey = (pageId: string, requesterId: string, approverId: string) =>
  `access-request:${pageId}:${requesterId}:${approverId}`;

/** "Fix login", "Fix login and Ship docs", "Fix login, Ship docs and 3 more". */
export function rowTitlesSnippet(titles: string[]): string {
  const named = titles.map((t) => t.trim() || "Untitled");
  if (named.length <= 2) return named.join(" and ");
  return `${named.slice(0, 2).join(", ")} and ${named.length - 2} more`;
}
