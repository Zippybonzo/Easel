import type {
  AccountDTO,
  LabelDTO,
  MailFolder,
  Recipient,
  TableColumn,
  ThreadPatch,
  ThreadQuery,
  ThreadRow,
  ViewDTO,
  ViewFilter,
  ViewGroup,
  ViewSort,
} from "./types";

/**
 * The pure half of the Mail screen: reading the address bar, turning a view into a query,
 * deciding which rows still belong after a change, and grouping rows for a table. Nothing in
 * here touches React or the network, so it is all unit tested.
 */

export const FOLDERS: MailFolder[] = [
  "inbox",
  "starred",
  "sent",
  "drafts",
  "archive",
  "spam",
  "trash",
  "all",
];
/** The folders the rail shows; Spam and All mail live in its "More" group. */
export const PRIMARY_FOLDERS: MailFolder[] = ["inbox", "starred", "sent", "drafts", "archive"];
export const MORE_FOLDERS: MailFolder[] = ["all", "spam", "trash"];

export const isFolder = (value: unknown): value is MailFolder =>
  typeof value === "string" && (FOLDERS as string[]).includes(value);

// ---------------------------------------------------------------------------------------------
// Where we are. /mail → the inbox; /mail/<folder>; /mail/v/<viewId>; /mail/l/<labelId>.
// ?t=<threadId> is the open conversation and ?a=<accountId> narrows to one account.

export type MailLocation =
  | { kind: "folder"; folder: MailFolder }
  | { kind: "view"; id: string }
  | { kind: "label"; id: string };

export type MailRoute = {
  loc: MailLocation;
  thread: string | null;
  account: string | null;
};

export const INBOX: MailLocation = { kind: "folder", folder: "inbox" };

/** `sub` is what follows /w/<slug>/mail, without a leading slash. */
export function parseMailRoute(sub: string, search: string): MailRoute {
  const parts = sub.split("/").filter(Boolean);
  const params = new URLSearchParams(search);
  let loc: MailLocation = INBOX;
  const [first, second] = parts;
  if (first === "v" && second) loc = { kind: "view", id: second };
  else if (first === "l" && second) loc = { kind: "label", id: second };
  else if (isFolder(first)) loc = { kind: "folder", folder: first };
  return { loc, thread: params.get("t") || null, account: params.get("a") || null };
}

export function mailHref(slug: string, route: Partial<MailRoute> & { loc?: MailLocation }): string {
  const base = `/w/${encodeURIComponent(slug)}/mail`;
  const loc = route.loc ?? INBOX;
  let path = base;
  if (loc.kind === "view") path = `${base}/v/${loc.id}`;
  else if (loc.kind === "label") path = `${base}/l/${loc.id}`;
  else if (loc.folder !== "inbox") path = `${base}/${loc.folder}`;
  const params = new URLSearchParams();
  if (route.account) params.set("a", route.account);
  if (route.thread) params.set("t", route.thread);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export const sameLocation = (a: MailLocation, b: MailLocation): boolean =>
  a.kind === b.kind &&
  (a.kind === "folder" ? a.folder === (b as typeof a).folder : a.id === (b as { id: string }).id);

// ---------------------------------------------------------------------------------------------
// A location's view: the filter, layout, sort and columns the list is showing. Folders and
// labels get a default; a saved view brings its own. Edits on top are a "draft" until saved.

export type ViewState = {
  layout: "list" | "table";
  filter: ViewFilter;
  sort: ViewSort;
  group: ViewGroup;
  columns: TableColumn[];
};

export const ALL_COLUMNS: TableColumn[] = [
  "from",
  "subject",
  "labels",
  "account",
  "received",
  "status",
];

export function baseView(
  loc: MailLocation,
  views: ViewDTO[],
  account: string | null,
  defaults: TableColumn[],
): ViewState {
  let state: ViewState = {
    layout: "list",
    filter: { folder: "inbox" },
    sort: "newest",
    group: "none",
    columns: defaults,
  };
  if (loc.kind === "folder") state = { ...state, filter: { folder: loc.folder } };
  else if (loc.kind === "label")
    state = { ...state, filter: { folder: "all", labelIds: [loc.id] } };
  else {
    const view = views.find((v) => v.id === loc.id);
    if (view)
      state = {
        layout: view.layout,
        filter: view.filter,
        sort: view.sort,
        group: view.group,
        columns: view.columns.length ? view.columns : defaults,
      };
  }
  if (account) state = { ...state, filter: { ...state.filter, accountId: account } };
  return state;
}

const sortedIds = (ids: string[] | undefined) => [...(ids ?? [])].sort();

export function sameFilter(a: ViewFilter, b: ViewFilter): boolean {
  return (
    a.folder === b.folder &&
    (a.accountId ?? null) === (b.accountId ?? null) &&
    sortedIds(a.labelIds).join() === sortedIds(b.labelIds).join() &&
    sortedIds(a.notLabelIds).join() === sortedIds(b.notLabelIds).join() &&
    !!a.unread === !!b.unread &&
    !!a.starred === !!b.starred &&
    !!a.hasAttachment === !!b.hasAttachment &&
    (a.from ?? "") === (b.from ?? "") &&
    (a.q ?? "") === (b.q ?? "")
  );
}

export function sameView(a: ViewState, b: ViewState): boolean {
  return (
    a.layout === b.layout &&
    a.sort === b.sort &&
    a.group === b.group &&
    a.columns.join() === b.columns.join() &&
    sameFilter(a.filter, b.filter)
  );
}

/**
 * What the server is asked for. It narrows by folder, account, one label, unread and text;
 * everything else in a filter is applied to the rows that come back (`matchesFilter`).
 */
export function toQuery(state: ViewState): ThreadQuery {
  const f = state.filter;
  const query: ThreadQuery = { folder: f.folder, sort: state.sort };
  if (f.accountId) query.account = f.accountId;
  if (f.labelIds?.length) query.label = f.labelIds[0];
  if (f.unread) query.unread = true;
  if (f.q?.trim()) query.q = f.q.trim();
  query.filter = JSON.stringify(f);
  return query;
}

export function queryString(query: ThreadQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === false || value === "") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/** Whether a row belongs under a filter. Folders the row cannot tell (Sent, Drafts) pass. */
export function matchesFilter(t: ThreadRow, f: ViewFilter): boolean {
  switch (f.folder) {
    case "inbox":
      if (!t.inInbox || t.trashed || t.spam) return false;
      break;
    case "starred":
      if (!t.starred || t.trashed || t.spam) return false;
      break;
    case "archive":
      if (t.inInbox || t.trashed || t.spam) return false;
      break;
    case "trash":
      if (!t.trashed) return false;
      break;
    case "spam":
      if (!t.spam || t.trashed) return false;
      break;
    case "all":
      if (t.trashed || t.spam) return false;
      break;
    default:
      break;
  }
  if (f.accountId && t.accountId !== f.accountId) return false;
  if (f.labelIds?.some((id) => !t.labelIds.includes(id))) return false;
  if (f.notLabelIds?.some((id) => t.labelIds.includes(id))) return false;
  if (f.unread && !t.unread) return false;
  if (f.starred && !t.starred) return false;
  if (f.hasAttachment && !t.hasAttachment) return false;
  if (f.from?.trim()) {
    const needle = f.from.trim().toLowerCase();
    if (!t.people.some((p) => p.name.toLowerCase().includes(needle) || p.address.includes(needle)))
      return false;
  }
  if (f.q?.trim()) {
    const needle = f.q.trim().toLowerCase();
    const hay = `${t.subject} ${t.snippet} ${t.people.map((p) => `${p.name} ${p.address}`).join(" ")}`;
    if (!hay.toLowerCase().includes(needle)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Optimistic edits and their undo.

export function applyPatch(t: ThreadRow, patch: ThreadPatch): ThreadRow {
  const next = { ...t };
  if (patch.unread !== undefined) next.unread = patch.unread;
  if (patch.starred !== undefined) next.starred = patch.starred;
  if (patch.inInbox !== undefined) next.inInbox = patch.inInbox;
  if (patch.trashed !== undefined) next.trashed = patch.trashed;
  if (patch.spam !== undefined) next.spam = patch.spam;
  if (patch.addLabelIds?.length || patch.removeLabelIds?.length) {
    const drop = new Set(patch.removeLabelIds ?? []);
    const kept = t.labelIds.filter((id) => !drop.has(id));
    for (const id of patch.addLabelIds ?? []) if (!kept.includes(id)) kept.push(id);
    next.labelIds = kept;
    next.autoLabelIds = t.autoLabelIds.filter((id) => kept.includes(id));
  }
  return next;
}

/** The patch that puts `t` back the way it was. */
export function invertPatch(t: ThreadRow, patch: ThreadPatch): ThreadPatch {
  const inverse: ThreadPatch = {};
  if (patch.unread !== undefined && patch.unread !== t.unread) inverse.unread = t.unread;
  if (patch.starred !== undefined && patch.starred !== t.starred) inverse.starred = t.starred;
  if (patch.inInbox !== undefined && patch.inInbox !== t.inInbox) inverse.inInbox = t.inInbox;
  if (patch.trashed !== undefined && patch.trashed !== t.trashed) inverse.trashed = t.trashed;
  if (patch.spam !== undefined && patch.spam !== t.spam) inverse.spam = t.spam;
  const added = (patch.addLabelIds ?? []).filter((id) => !t.labelIds.includes(id));
  const removed = (patch.removeLabelIds ?? []).filter((id) => t.labelIds.includes(id));
  if (added.length) inverse.removeLabelIds = added;
  if (removed.length) inverse.addLabelIds = removed;
  return inverse;
}

export const isEmptyPatch = (p: ThreadPatch): boolean => Object.keys(p).length === 0;

/** Rows that need the same inverse go together, so an undo is one request per kind of change. */
export function groupInverses(
  rows: ThreadRow[],
  patch: ThreadPatch,
): { ids: string[]; patch: ThreadPatch }[] {
  const groups = new Map<string, { ids: string[]; patch: ThreadPatch }>();
  for (const row of rows) {
    const inverse = invertPatch(row, patch);
    if (isEmptyPatch(inverse)) continue;
    const key = JSON.stringify(inverse);
    const group = groups.get(key);
    if (group) group.ids.push(row.id);
    else groups.set(key, { ids: [row.id], patch: inverse });
  }
  return [...groups.values()];
}

/** A short past-tense line for the undo toast. */
export function patchMessage(patch: ThreadPatch, count: number): string {
  const noun = count === 1 ? "Conversation" : `${count} conversations`;
  if (patch.trashed === true) return `${noun} moved to trash`;
  if (patch.trashed === false) return `${noun} restored`;
  if (patch.spam === true) return `${noun} marked as spam`;
  if (patch.inInbox === false) return `${noun} archived`;
  if (patch.inInbox === true) return `${noun} moved to your inbox`;
  if (patch.starred === true) return `${noun} starred`;
  if (patch.starred === false) return `${noun} unstarred`;
  if (patch.unread === true) return `${noun} marked as unread`;
  if (patch.unread === false) return `${noun} marked as read`;
  return `${noun} updated`;
}

export function sortRows(rows: ThreadRow[], sort: ViewSort): ThreadRow[] {
  const dir = sort === "oldest" ? 1 : -1;
  return [...rows].sort((a, b) =>
    a.lastMessageAt === b.lastMessageAt
      ? a.id < b.id
        ? dir
        : -dir
      : a.lastMessageAt < b.lastMessageAt
        ? -dir
        : dir,
  );
}

/** Puts a row back where it sorts (after an undo), replacing any copy already there. */
export function insertSorted(rows: ThreadRow[], row: ThreadRow, sort: ViewSort): ThreadRow[] {
  return sortRows([...rows.filter((r) => r.id !== row.id), row], sort);
}

/** The row to open after `id` leaves the list: the next one down, else the one above. */
export function neighbour(rows: ThreadRow[], id: string): string | null {
  const at = rows.findIndex((r) => r.id === id);
  if (at === -1) return null;
  return rows[at + 1]?.id ?? rows[at - 1]?.id ?? null;
}

// ---------------------------------------------------------------------------------------------
// Rows, people, dates.

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** Today: the time. This year: "Mar 4". Before: "Mar 4, 2024". */
export function shortDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (sameDay(d, now))
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear())
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** For message headers: "Tue, Mar 4, 3:42 PM". */
export function longDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A day heading for grouping: Today, Yesterday, This week, then the month. */
export function dayBucket(iso: string, now: Date = new Date()): { key: string; label: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { key: "unknown", label: "Earlier" };
  if (sameDay(d, now)) return { key: "0-today", label: "Today" };
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return { key: "1-yesterday", label: "Yesterday" };
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (days < 7) return { key: "2-week", label: "Earlier this week" };
  if (days < 31) return { key: "3-month", label: "Earlier this month" };
  const label = d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return { key: `4-${d.getFullYear()}-${String(d.getMonth()).padStart(2, "0")}`, label };
}

export function firstName(name: string, address: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed.split(/\s+/)[0]!;
  return address.split("@")[0] ?? address;
}

/** "Ada, me" · "Ada, Bob +2". Our own messages read as "me"; the same person appears once. */
export function peopleLabel(people: ThreadRow["people"], max = 3): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const p of people) {
    const key = p.outgoing ? "me" : p.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(p.outgoing ? "me" : firstName(p.name, p.address));
  }
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

/** Who a thread is "from" for sorting, grouping and the Table's From column. */
export function mainSender(t: ThreadRow): { name: string; address: string } {
  const incoming = [...t.people].reverse().find((p) => !p.outgoing) ?? t.people[0];
  if (!incoming) return { name: "Unknown", address: "" };
  return { name: incoming.name || incoming.address, address: incoming.address };
}

export const recipientText = (r: Recipient): string =>
  r.name ? `${r.name} <${r.address}>` : r.address;

const AVATAR_COLORS = [
  "#eb5757",
  "#dd6b20",
  "#d9a406",
  "#0f9d58",
  "#0b8043",
  "#2383e2",
  "#6940a5",
  "#ad1a72",
  "#c14c8a",
  "#337ea9",
];

/** The same address always gets the same colour. */
export function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export function initialsOf(name: string, address: string): string {
  const source = name.trim() || address.split("@")[0] || "?";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  return (
    (words[0]?.[0] ?? "?") + (words.length > 1 ? (words.at(-1)?.[0] ?? "") : "")
  ).toUpperCase();
}

// ---------------------------------------------------------------------------------------------
// Grouping for the Table.

export type RowGroup = { key: string; label: string; color?: string; rows: ThreadRow[] };

type GroupContext = { labels: LabelDTO[]; accounts: AccountDTO[]; now?: Date };

export function groupRows(rows: ThreadRow[], by: ViewGroup, ctx: GroupContext): RowGroup[] {
  if (by === "none") return [{ key: "all", label: "", rows }];
  const groups = new Map<string, RowGroup & { order: string }>();
  const add = (key: string, label: string, order: string, row: ThreadRow, color?: string) => {
    const existing = groups.get(key);
    if (existing) existing.rows.push(row);
    else groups.set(key, { key, label, color, order, rows: [row] });
  };
  for (const row of rows) {
    if (by === "label") {
      const label = ctx.labels.find((l) => row.labelIds.includes(l.id));
      if (label) add(label.id, label.name, `1-${label.name.toLowerCase()}`, row, label.color);
      else add("none", "No label", "9", row);
    } else if (by === "account") {
      const account = ctx.accounts.find((a) => a.id === row.accountId);
      add(
        row.accountId,
        account?.address ?? "Unknown account",
        `1-${account?.address ?? "~"}`,
        row,
        account?.color,
      );
    } else if (by === "sender") {
      const sender = mainSender(row);
      const key = sender.address.toLowerCase() || "unknown";
      add(key, sender.name, `1-${sender.name.toLowerCase()}`, row);
    } else {
      const bucket = dayBucket(row.lastMessageAt, ctx.now);
      add(bucket.key, bucket.label, bucket.key, row);
    }
  }
  const list = [...groups.values()];
  // Days keep newest-first however the rows are sorted; the rest read alphabetically.
  list.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  return list.map(({ order: _order, ...group }) => group);
}

export type FlatRow =
  | { kind: "group"; key: string; label: string; color?: string; count: number; collapsed: boolean }
  | { kind: "thread"; key: string; thread: ThreadRow };

export function flatten(groups: RowGroup[], collapsed: ReadonlySet<string>): FlatRow[] {
  const out: FlatRow[] = [];
  for (const g of groups) {
    const isCollapsed = collapsed.has(g.key);
    if (g.label)
      out.push({
        kind: "group",
        key: `g:${g.key}`,
        label: g.label,
        color: g.color,
        count: g.rows.length,
        collapsed: isCollapsed,
      });
    if (!isCollapsed) for (const t of g.rows) out.push({ kind: "thread", key: t.id, thread: t });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The chips under the toolbar: one per active filter, each able to remove itself.

export type FilterChip = {
  id: string;
  label: string;
  /** The label's colour, for label chips. */
  color?: string;
  clear: (f: ViewFilter) => ViewFilter;
};

export function filterChips(
  filter: ViewFilter,
  ctx: { labels: LabelDTO[]; accounts: AccountDTO[] },
): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const id of filter.labelIds ?? []) {
    const label = ctx.labels.find((l) => l.id === id);
    chips.push({
      id: `label:${id}`,
      label: label ? label.name : "Deleted label",
      color: label?.color,
      clear: (f) => ({ ...f, labelIds: f.labelIds?.filter((x) => x !== id) }),
    });
  }
  for (const id of filter.notLabelIds ?? []) {
    const label = ctx.labels.find((l) => l.id === id);
    chips.push({
      id: `not:${id}`,
      label: `Not ${label ? label.name : "a deleted label"}`,
      clear: (f) => ({ ...f, notLabelIds: f.notLabelIds?.filter((x) => x !== id) }),
    });
  }
  if (filter.accountId) {
    const account = ctx.accounts.find((a) => a.id === filter.accountId);
    chips.push({
      id: "account",
      label: account?.address ?? "Account",
      color: account?.color,
      clear: (f) => ({ ...f, accountId: undefined }),
    });
  }
  if (filter.unread)
    chips.push({ id: "unread", label: "Unread", clear: (f) => ({ ...f, unread: undefined }) });
  if (filter.starred)
    chips.push({ id: "starred", label: "Starred", clear: (f) => ({ ...f, starred: undefined }) });
  if (filter.hasAttachment)
    chips.push({
      id: "attachment",
      label: "Has attachment",
      clear: (f) => ({ ...f, hasAttachment: undefined }),
    });
  if (filter.from?.trim())
    chips.push({
      id: "from",
      label: `From “${filter.from.trim()}”`,
      clear: (f) => ({ ...f, from: undefined }),
    });
  return chips;
}

export const COLUMN_LABELS: Record<TableColumn, string> = {
  from: "From",
  subject: "Subject",
  labels: "Labels",
  account: "Account",
  received: "Received",
  status: "Status",
};

export const GROUP_LABELS: Record<ViewGroup, string> = {
  none: "No grouping",
  label: "Label",
  account: "Account",
  sender: "Sender",
  day: "Day",
};

/** CSS grid columns for the Table, by what is shown. */
export function gridTemplate(columns: TableColumn[]): string {
  const widths: Record<TableColumn, string> = {
    from: "minmax(140px, 200px)",
    subject: "minmax(260px, 1fr)",
    labels: "minmax(140px, 240px)",
    account: "minmax(130px, 180px)",
    received: "96px",
    status: "92px",
  };
  return ["36px", ...ALL_COLUMNS.filter((c) => columns.includes(c)).map((c) => widths[c])].join(
    " ",
  );
}

export const visibleColumns = (columns: TableColumn[]): TableColumn[] =>
  ALL_COLUMNS.filter((c) => columns.includes(c));

/** Splits a bare local part like "Thomas" / "thomas@" into something claimable. */
export const cleanLocalPart = (value: string): string =>
  value
    .toLowerCase()
    .replace(/@.*$/, "")
    .replace(/[^a-z0-9._+-]/g, "")
    .slice(0, 40);
