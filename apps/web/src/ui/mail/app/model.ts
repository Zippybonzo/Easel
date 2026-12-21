import type { DatabaseDTO, RowDTO, SelectOptionDTO, ViewDTO } from "@/database/types";
import type { MailBootstrap, MailDatabaseInfo } from "@/lib/mail/types";
import { inlineToPlain } from "@/lib/rich-text";

/**
 * How the Mail app reads rows of the Mail database. The database stays the source of what is
 * shown (its filters, sorts and groups decide which rows and in what order); this only turns a
 * row's values into what a mailbox line needs, and folds a conversation's emails into one line.
 */

export type MailFolderKey = "inbox" | "all" | "sent" | "drafts" | "spam" | "trash";

export const FOLDER_ORDER: MailFolderKey[] = ["all", "sent", "drafts", "spam", "trash"];

const FOLDER_NAMES: Record<MailFolderKey, RegExp> = {
  inbox: /^inbox$/i,
  all: /^all mail$/i,
  sent: /^sent$/i,
  drafts: /^drafts$/i,
  spam: /^(spam|junk)$/i,
  trash: /^(trash|deleted|bin)$/i,
};

/** Which fixed folder a view is, if any. Marked views win; older ones are known by name. */
export function folderOf(view: Pick<ViewDTO, "name" | "options">): MailFolderKey | null {
  const marked = view.options?.mailFolder;
  if (marked && marked in FOLDER_NAMES) return marked as MailFolderKey;
  for (const [key, re] of Object.entries(FOLDER_NAMES))
    if (re.test(view.name.trim())) return key as MailFolderKey;
  return null;
}

export type MailLine = {
  /** The newest email's row: what opens and what actions start from. */
  id: string;
  /** Every row folded into this line (the conversation's emails in this view). */
  rowIds: string[];
  subject: string;
  /** "Ada Lovelace", or "me" for mail sent from one of the member's accounts. */
  sender: string;
  senderAddress: string;
  /** Everyone on the line, newest last ("Ada, me"). */
  people: string[];
  to: string;
  preview: string;
  date: string | null;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  inbox: boolean;
  sent: boolean;
  draft: boolean;
  scheduled: boolean;
  trashed: boolean;
  spam: boolean;
  attachments: boolean;
  sourceId: string | null;
  thread: string | null;
  count: number;
  row: RowDTO;
};

const plain = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? inlineToPlain(value) : "";

/** "Ada Lovelace <ada@x.com>" → name and address; "Me (me@x.com)" → me. */
export function parsePerson(raw: string): { name: string; address: string; me: boolean } {
  const text = raw.trim();
  const mine = /^me\b(?:\s*\(([^)]*)\))?/i.exec(text);
  if (mine) return { name: "me", address: mine[1]?.trim() ?? "", me: true };
  const angle = /^(.*?)\s*<([^>]+)>\s*$/.exec(text);
  if (angle) {
    const name = angle[1]!.replace(/^"|"$/g, "").trim();
    return { name: name || angle[2]!.trim(), address: angle[2]!.trim(), me: false };
  }
  return { name: text, address: text.includes("@") ? text : "", me: false };
}

/** The first name or two of a list of recipients ("Ada, Bob +2"). */
export function shortPeople(raw: string, max = 2): string {
  const people = raw
    .split(/,(?![^<]*>)/)
    .map((p) => parsePerson(p))
    .filter((p) => p.name || p.address);
  const names = people.map((p) => p.name || p.address);
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

export function readLine(row: RowDTO, info: MailDatabaseInfo): MailLine {
  const v = row.values;
  const p = info.props;
  const states = new Set<string>(Array.isArray(v[p.state]) ? v[p.state] : []);
  const has = (name: string) => !!info.states[name] && states.has(info.states[name]!);
  const from = parsePerson(plain(v[p.from]));
  const to = plain(v[p.to]);
  const sent = has("Sent");
  const draft = has("Draft");
  const scheduled = has("Scheduled");
  const sender =
    draft || scheduled
      ? "Draft"
      : from.me
        ? to
          ? `To: ${shortPeople(to, 1)}`
          : "me"
        : from.name || from.address || "Unknown sender";
  const date = v[p.date] && typeof v[p.date] === "object" ? (v[p.date].start ?? null) : null;
  return {
    id: row.id,
    rowIds: [row.id],
    subject: row.title?.trim() || plain(v[p.subject]) || "(no subject)",
    sender,
    senderAddress: from.me ? from.address : from.address || String(v[p.fromAddress] ?? ""),
    people: [from.me ? "me" : from.name || from.address],
    to,
    preview: plain(v[p.preview]),
    date,
    labelIds: Array.isArray(v[p.labels]) ? v[p.labels] : [],
    unread: has("Unread"),
    starred: has("Starred"),
    inbox: has("Inbox"),
    sent,
    draft,
    scheduled,
    trashed: has("Deleted"),
    spam: has("Spam"),
    attachments: v[p.attachments] === true,
    sourceId: typeof v[p.source] === "string" ? v[p.source] : null,
    thread: p.thread ? plain(v[p.thread]) || null : null,
    count: 1,
    row,
  };
}

/**
 * One line per conversation, in the order the view put the rows. The first (top) email of a
 * conversation is the one shown; the rest fold into it. Rows without a conversation id stay
 * on their own lines.
 */
export function foldConversations(lines: MailLine[]): MailLine[] {
  const out: MailLine[] = [];
  const byThread = new Map<string, MailLine>();
  for (const line of lines) {
    const key = line.thread && !line.draft && !line.scheduled ? line.thread : null;
    const head = key ? byThread.get(key) : undefined;
    if (!head) {
      const copy = { ...line, rowIds: [...line.rowIds], people: [...line.people] };
      out.push(copy);
      if (key) byThread.set(key, copy);
      continue;
    }
    head.rowIds.push(line.id);
    head.count += 1;
    head.unread ||= line.unread;
    head.starred ||= line.starred;
    head.attachments ||= line.attachments;
    for (const person of line.people)
      if (!head.people.includes(person)) head.people.unshift(person);
    for (const label of line.labelIds)
      if (!head.labelIds.includes(label)) head.labelIds.push(label);
  }
  return out;
}

/** The line's names, Notion Mail style: "Chris M." or "Ada, me". */
export function lineNames(line: MailLine): string {
  if (line.draft || line.scheduled || line.sender.startsWith("To:")) return line.sender;
  const names = line.people.map((n) => (n === "me" ? "me" : shortName(n)));
  if (names.length <= 1) return line.sender;
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} … ${names[names.length - 1]}`;
}

/** "Chris Martin" → "Chris M."; one word stays as it is. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2 || name.includes("@")) return name;
  return `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}

/** Time sections for an ungrouped list: Today, Yesterday, Last 7 days, Last 30 days, months. */
export function timeSection(iso: string | null, now = new Date()): { key: string; label: string } {
  if (!iso) return { key: "z", label: "No date" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { key: "z", label: "No date" };
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days <= 0) return { key: "0", label: "Today" };
  if (days === 1) return { key: "1", label: "Yesterday" };
  if (days < 7) return { key: "2", label: "Last 7 days" };
  if (days < 30) return { key: "3", label: "Last 30 days" };
  const month = d.toLocaleDateString(undefined, {
    month: "long",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return { key: `4-${d.getFullYear()}-${String(d.getMonth()).padStart(2, "0")}`, label: month };
}

/** A date for the right edge of a line: a time today, "Apr 12" this year, else with the year. */
export function lineDate(iso: string | null, now = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear())
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export const labelOptions = (
  database: Pick<DatabaseDTO, "properties"> | null | undefined,
  info: MailDatabaseInfo,
): Map<string, SelectOptionDTO> =>
  new Map(
    (database?.properties.find((p) => p.id === info.props.labels)?.options ?? []).map((o) => [
      o.id,
      o,
    ]),
  );

/** The State value with these states switched on or off, leaving the rest as they were. */
export function withStates(
  current: unknown,
  info: MailDatabaseInfo,
  change: Partial<Record<string, boolean>>,
): string[] {
  const next = new Set<string>(Array.isArray(current) ? current : []);
  for (const [name, on] of Object.entries(change)) {
    const id = info.states[name];
    if (!id) continue;
    if (on) next.add(id);
    else next.delete(id);
  }
  return [...next];
}

/** Properties that are the mailbox itself; a view's other visible properties show as chips. */
export function builtInProps(info: MailDatabaseInfo): Set<string> {
  return new Set(Object.values(info.props));
}

export const accountForSource = (boot: MailBootstrap, sourceId: string | null) => {
  if (!sourceId || !boot.database) return null;
  const accountId = Object.entries(boot.database.sources).find(([, s]) => s === sourceId)?.[0];
  return boot.accounts.find((a) => a.id === accountId) ?? null;
};
