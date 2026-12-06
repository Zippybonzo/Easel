import { nowIso } from "./time";

export type InboxFilter = "unread" | "all";

export const INBOX_PANEL_ID = "easel-inbox";

export type InboxItem = {
  id: string;
  kind: string;
  read_at: string | null;
  created_at: string;
  page_id: string | null;
  page_title: string | null;
  page_icon: string | null;
  actor_id: string | null;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
  payload_json: unknown;
};

export const filterInbox = (items: InboxItem[], filter: InboxFilter): InboxItem[] =>
  filter === "unread" ? items.filter((item) => !item.read_at) : items;

export const countUnread = (items: InboxItem[]): number =>
  items.reduce((total, item) => (item.read_at ? total : total + 1), 0);

export function markInboxRead(
  items: InboxItem[],
  ids?: readonly string[],
  at: string = nowIso(),
): InboxItem[] {
  const only = ids ? new Set(ids) : null;
  let changed = false;
  const next = items.map((item) => {
    if (item.read_at || (only && !only.has(item.id))) return item;
    changed = true;
    return { ...item, read_at: at };
  });
  return changed ? next : items;
}

export function markInboxUnread(items: InboxItem[], ids: readonly string[]): InboxItem[] {
  const only = new Set(ids);
  let changed = false;
  const next = items.map((item) => {
    if (!item.read_at || !only.has(item.id)) return item;
    changed = true;
    return { ...item, read_at: null };
  });
  return changed ? next : items;
}

export function parseJsonField(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function payloadSnippet(payload: unknown): string | null {
  const parsed = parseJsonField(payload);
  if (!parsed || typeof parsed !== "object") return null;
  const snippet = (parsed as { snippet?: unknown }).snippet;
  return typeof snippet === "string" && snippet ? snippet : null;
}
