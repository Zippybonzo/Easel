import type { ColorRule, FilterGroup } from "@/database/types";
import { newId } from "@/lib/ids";
import { displayName, formatRecipient } from "@/lib/mail/addresses";
import type { ThreadPatch } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { eq, sql } from "drizzle-orm";
import { localDelete, localGet, localSet } from "../cache/local";
import { all, db, first, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { loadProperties } from "../db/queries/database";
import {
  createDatabase,
  createProperty,
  deleteSelectOption,
  upsertSelectOption,
} from "../db/queries/properties";
import { createRow, deleteRows, updateRowValues } from "../db/queries/row-writes";
import { createView } from "../db/queries/views";
import { mailUsers, pages, properties, views } from "../db/schema";
import { enqueue } from "../queue/producer";
import { type MailHome, mailHome } from "./home";
import type { AccountRecord } from "./providers/types";

/**
 * Mail is a database. Every member has one "Mail" database in their home workspace's Private
 * section, and every email is a page in it: Subject is the title; From, To, Cc, Date, Labels
 * (categories), State (Inbox, Unread, Starred, Sent, Draft, Scheduled, Archived, Spam,
 * Deleted), Source (which mailbox) and In reply to / Replies (the reply chain, a two-way
 * relation onto itself) are properties. Every database feature works on it: views, filters,
 * sorts, groups, colour rules, formulas, relations to other databases, automations.
 *
 * The mail tables stay the source of truth for what providers know; this file keeps the rows
 * in step (`mirror*`) and turns edits made on rows back into mail actions (`onMailRowEdited`).
 * Properties the member adds are theirs: Mail never writes them.
 */

export const MAIL_STATES = [
  { name: "Inbox", color: "blue" },
  { name: "Unread", color: "red" },
  { name: "Starred", color: "yellow" },
  { name: "Sent", color: "green" },
  { name: "Draft", color: "gray" },
  { name: "Scheduled", color: "purple" },
  { name: "Archived", color: "brown" },
  { name: "Spam", color: "orange" },
  { name: "Deleted", color: "pink" },
] as const;
export type MailState = (typeof MAIL_STATES)[number]["name"];

type Role =
  | "subject"
  | "from"
  | "fromAddress"
  | "to"
  | "cc"
  | "date"
  | "labels"
  | "state"
  | "source"
  | "inReplyTo"
  | "replies"
  | "attachments"
  | "preview"
  | "summary"
  | "conversation"
  | "thread";

type RoleSpec = {
  role: Exclude<Role, "subject" | "replies">;
  name: string;
  type: string;
  hidden?: boolean;
  /** Column width in tables, px. */
  width?: number;
  config?: Record<string, unknown>;
};

/** In the order they appear. Subject (the title) and Replies (made by the relation) aside. */
const ROLES: RoleSpec[] = [
  { role: "from", name: "From", type: "text", width: 210 },
  { role: "to", name: "To", type: "text", width: 210 },
  { role: "date", name: "Date", type: "date", width: 170, config: { timeFormat: "default" } },
  { role: "labels", name: "Labels", type: "multi_select", width: 170 },
  { role: "state", name: "State", type: "multi_select", width: 200 },
  { role: "source", name: "Source", type: "select", width: 200 },
  { role: "preview", name: "Preview", type: "text", width: 320, hidden: true },
  { role: "cc", name: "Cc", type: "text", hidden: true },
  { role: "fromAddress", name: "From address", type: "email", hidden: true },
  { role: "attachments", name: "Attachments", type: "checkbox", hidden: true },
  { role: "summary", name: "Summary", type: "text", hidden: true },
  { role: "conversation", name: "Conversation", type: "text", hidden: true },
  /** The conversation's id: what the Mail app collapses a conversation's emails by. */
  { role: "thread", name: "Thread ID", type: "text", hidden: true },
  {
    role: "inReplyTo",
    name: "In reply to",
    type: "relation",
    hidden: true,
    config: { limit: "single", twoWay: true },
  },
];

/** What a member's Mail database looks like to the code: where each piece lives. */
export type MailDb = {
  userId: string;
  workspaceId: string;
  databaseId: string;
  prop: Record<Role, string>;
  state: Record<MailState, string>;
  /** Source option per account id. */
  source: Record<string, string>;
  /** Bookkeeping that rides along with the mapping (one-off repairs done…). */
  meta?: Record<string, string>;
};

const CACHE_MS = 5 * 60_000;
const cacheKey = (userId: string) => `maildb:${userId}`;
const isMailDbKey = (databaseId: string) => `maildb?:${databaseId}`;

function readMapping(home: MailHome): MailDb | null {
  const raw = home.propsJson ?? {};
  if (!home.databaseId || !raw["prop:subject"]) return null;
  const pick = (prefix: string) =>
    Object.fromEntries(
      Object.entries(raw)
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, v]) => [k.slice(prefix.length), v]),
    );
  return {
    userId: home.userId,
    workspaceId: home.workspaceId,
    databaseId: home.databaseId,
    prop: pick("prop:") as MailDb["prop"],
    state: pick("state:") as MailDb["state"],
    source: pick("source:"),
    meta: pick("meta:"),
  };
}

async function saveMapping(m: MailDb): Promise<void> {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(m.prop)) flat[`prop:${k}`] = v;
  for (const [k, v] of Object.entries(m.state)) flat[`state:${k}`] = v;
  for (const [k, v] of Object.entries(m.source)) flat[`source:${k}`] = v;
  for (const [k, v] of Object.entries(m.meta ?? {})) flat[`meta:${k}`] = v;
  // The member's preferences live in the same column (`pref:…`, ./home.ts): keep them.
  const current = await mailHome(m.userId);
  for (const [k, v] of Object.entries((current?.propsJson ?? {}) as Record<string, string>))
    if (k.startsWith("pref:")) flat[k] = v;
  await db()
    .update(mailUsers)
    .set({ databaseId: m.databaseId, propsJson: flat, updatedAt: nowIso() })
    .where(eq(mailUsers.userId, m.userId));
  localSet(cacheKey(m.userId), m, CACHE_MS);
  localSet(isMailDbKey(m.databaseId), m.userId, CACHE_MS);
}

// ── Provisioning ────────────────────────────────────────────────────────────────────────────

const containsAll = (propertyId: string, ...ids: string[]) =>
  ids.map((id) => ({ property: propertyId, operator: "contains", value: id }));
const lacks = (propertyId: string, ...ids: string[]) =>
  ids.map((id) => ({ property: propertyId, operator: "does_not_contain", value: id }));

/** The views a new Mail database starts with. Members add, change and delete them freely. */
function starterViews(m: MailDb) {
  const s = m.state;
  const p = m.prop;
  const listed = [p.subject, p.from, p.labels, p.date];
  const tableCols = [p.subject, p.from, p.to, p.labels, p.state, p.source, p.date];
  const newest = [{ property: p.date, direction: "desc" as const }];
  const and = (...conditions: FilterGroup["conditions"]): FilterGroup => ({
    op: "and",
    conditions,
  });
  // Unread mail: the subject cell is tinted, the rest of the row stays calm.
  const unreadTint: ColorRule = {
    id: newId(),
    color: "blue",
    propertyId: p.subject,
    filter: and(...containsAll(p.state, s.Unread)),
  };
  const labelTint: ColorRule = {
    id: newId(),
    color: "orange",
    propertyId: p.state,
    filter: and(...containsAll(p.state, s.Starred)),
  };
  const live = lacks(p.state, s.Deleted, s.Spam);
  return [
    {
      name: "Inbox",
      icon: "📥",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Inbox), ...live),
      sorts: newest,
      visible: listed,
      options: {
        colorRules: [unreadTint, labelTint],
        openAs: "side" as const,
        hideFilterBar: true,
      },
    },
    {
      name: "Unread",
      icon: "🔵",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Unread), ...live),
      sorts: newest,
      visible: listed,
      options: { openAs: "side" as const, hideFilterBar: true },
    },
    {
      // Notion Mail's grouped inbox: a section per label, its chip as the heading.
      name: "By label",
      icon: "🏷️",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Inbox), ...live),
      sorts: newest,
      visible: listed,
      group: { propertyId: p.labels, hideEmpty: true },
      options: { openAs: "side" as const, hideFilterBar: true },
    },
    {
      name: "Starred",
      icon: "⭐",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Starred), ...live),
      sorts: newest,
      visible: listed,
      options: { openAs: "side" as const, hideFilterBar: true },
    },
    {
      name: "Sent",
      icon: "📤",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Sent), ...lacks(p.state, s.Deleted)),
      sorts: newest,
      visible: [p.subject, p.to, p.labels, p.date],
      options: { openAs: "side" as const, hideFilterBar: true },
    },
    {
      name: "Drafts",
      icon: "📝",
      layout: "table" as const,
      filter: {
        op: "or" as const,
        conditions: [...containsAll(p.state, s.Draft), ...containsAll(p.state, s.Scheduled)],
      },
      sorts: newest,
      visible: [p.subject, p.to, p.state, p.source, p.date],
      options: { openAs: "side" as const, hideFilterBar: true },
    },
    {
      name: "Calendar",
      icon: "📅",
      layout: "calendar" as const,
      filter: and(...live),
      sorts: newest,
      visible: [p.subject, p.from],
      options: { dateProperty: p.date, openAs: "side" as const, hideFilterBar: true },
    },
    {
      name: "All mail",
      icon: "🗂️",
      layout: "table" as const,
      filter: and(...live),
      sorts: newest,
      visible: tableCols,
      options: { openAs: "side" as const, showVerticalLines: true, hideFilterBar: true },
    },
    {
      name: "Deleted",
      icon: "🗑️",
      layout: "table" as const,
      filter: and(...containsAll(p.state, s.Deleted)),
      sorts: newest,
      visible: listed,
      options: { openAs: "side" as const, hideFilterBar: true },
    },
  ];
}

/** Creates whatever is missing: the database, a managed property someone deleted, an option. */
async function provision(home: MailHome, existing: MailDb | null): Promise<MailDb> {
  const actorId = home.userId;
  let databaseId = existing?.databaseId ?? null;
  if (databaseId) {
    const page = await first<{ id: string; archived_at: string | null; workspace_id: string }>(
      "SELECT id, archived_at, workspace_id FROM pages WHERE id = ?",
      [databaseId],
    );
    if (!page || page.archived_at || page.workspace_id !== home.workspaceId) databaseId = null;
  }
  let fresh = false;
  let firstViewId: string | null = null;
  if (!databaseId) {
    const created = await createDatabase({
      parentType: "workspace_private",
      parentId: null,
      title: "Mail",
      actorId,
      workspaceId: home.workspaceId,
      layout: "table",
      withDefaultProperties: false,
    });
    databaseId = created.databaseId;
    firstViewId = created.viewId;
    fresh = true;
    await db()
      .update(pages)
      .set({ iconJson: { type: "emoji", emoji: "✉️" }, updatedAt: nowIso() })
      .where(eq(pages.id, databaseId));
  }

  const props = await loadProperties(databaseId);
  const byId = new Map(props.map((p) => [p.id, p]));
  const known = fresh ? null : existing;
  const prop = {} as Record<Role, string>;

  const title = props.find((p) => p.type === "title")!;
  prop.subject = title.id;
  if (fresh)
    await db()
      .update(properties)
      .set({ name: "Subject", width: 320, updatedAt: nowIso() })
      .where(eq(properties.id, title.id));

  for (const spec of ROLES) {
    const have = known?.prop[spec.role];
    if (have && byId.has(have)) {
      prop[spec.role] = have;
      continue;
    }
    const config =
      spec.type === "relation" ? { ...spec.config, targetDatabaseId: databaseId } : spec.config;
    const created = await createProperty({
      databaseId,
      name: spec.name,
      type: spec.type as never,
      config,
      actorId,
      ...(spec.role === "state"
        ? { options: MAIL_STATES.map((o) => ({ name: o.name, color: o.color })) }
        : {}),
      ...(spec.type === "relation" ? { mirrorName: "Replies" } : {}),
    });
    prop[spec.role] = created.id;
    if (spec.hidden || spec.width)
      await db()
        .update(properties)
        .set({
          ...(spec.hidden ? { hiddenByDefault: 1 } : {}),
          ...(spec.width ? { width: spec.width } : {}),
        })
        .where(eq(properties.id, created.id));
    if (spec.type === "relation") {
      const mirror = (await loadProperties(databaseId)).find(
        (p) => p.config?.syncedPropertyId === created.id,
      );
      if (mirror) prop.replies = mirror.id;
    }
  }
  if (!prop.replies) {
    const replies = (await loadProperties(databaseId)).find(
      (p) => p.config?.syncedPropertyId === prop.inReplyTo,
    );
    prop.replies = replies?.id ?? prop.inReplyTo;
  }

  // State options: by name, created when someone deleted one.
  const stateOptions =
    (await loadProperties(databaseId)).find((p) => p.id === prop.state)?.options ?? [];
  const state = {} as Record<MailState, string>;
  for (const s of MAIL_STATES) {
    const kept = known?.state[s.name];
    const found =
      stateOptions.find((o) => o.id === kept) ?? stateOptions.find((o) => o.name === s.name);
    state[s.name] =
      found?.id ??
      (await upsertSelectOption({ propertyId: prop.state, name: s.name, color: s.color }));
  }

  const mapping: MailDb = {
    userId: home.userId,
    workspaceId: home.workspaceId,
    databaseId,
    prop,
    state,
    source: known?.source ?? {},
    meta: known?.meta ?? {},
  };

  if (fresh) {
    // The default view becomes Inbox; the rest follow it.
    const specs = starterViews(mapping);
    for (const [i, spec] of specs.entries()) {
      const viewId =
        i === 0 && firstViewId
          ? firstViewId
          : (
              await createView({
                databaseId,
                name: spec.name,
                layout: spec.layout,
                actorId,
                options: spec.options as never,
              })
            ).id;
      await db()
        .update(views)
        .set({
          name: spec.name,
          icon: spec.icon,
          filterJson: spec.filter as never,
          sortsJson: spec.sorts,
          visiblePropertiesJson: spec.visible,
          ...("group" in spec && spec.group ? { groupJson: spec.group as never } : {}),
          optionsJson: spec.options as never,
          updatedAt: nowIso(),
        })
        .where(eq(views.id, viewId));
    }
  }
  await saveMapping(mapping);
  return mapping;
}

// ── Folders ─────────────────────────────────────────────────────────────────────────────────

/**
 * The fixed places every mailbox has, shown in the Mail app's "Mail" section rather than among
 * the member's own views. Each is an ordinary view of the Mail database marked with
 * `options.mailFolder`; members can still change its filter, sort or layout.
 */
export const MAIL_FOLDER_KEYS = ["inbox", "all", "sent", "drafts", "spam", "trash"] as const;
export type MailFolderKey = (typeof MAIL_FOLDER_KEYS)[number];

const FOLDER_NAMES: Record<MailFolderKey, RegExp> = {
  inbox: /^inbox$/i,
  all: /^all mail$/i,
  sent: /^sent$/i,
  drafts: /^drafts$/i,
  spam: /^(spam|junk)$/i,
  trash: /^(trash|deleted|bin)$/i,
};

const foldersKey = (databaseId: string) => `mailfolders:${databaseId}`;

/**
 * Marks the folder views (by name, for databases made before folders were marked) and makes
 * the ones that are missing. Idempotent; cheap after the first call per isolate.
 */
export async function ensureMailFolders(m: MailDb): Promise<void> {
  if (localGet<boolean>(foldersKey(m.databaseId))) return;
  const rows = await all<{ id: string; name: string; options_json: string | null }>(
    "SELECT id, name, options_json FROM views WHERE database_id = ? AND container_id IS NULL AND owner_block_id IS NULL ORDER BY sort_index",
    [m.databaseId],
  );
  const parsed = rows.map((r) => ({
    ...r,
    options: (r.options_json ? JSON.parse(r.options_json) : {}) as Record<string, unknown>,
  }));
  const s = m.state;
  const p = m.prop;
  const and = (...conditions: FilterGroup["conditions"]): FilterGroup => ({
    op: "and",
    conditions,
  });
  const make: Partial<Record<MailFolderKey, { name: string; icon: string; filter: FilterGroup }>> =
    {
      all: { name: "All mail", icon: "🗂️", filter: and(...lacks(p.state, s.Deleted, s.Spam)) },
      sent: {
        name: "Sent",
        icon: "📤",
        filter: and(...containsAll(p.state, s.Sent), ...lacks(p.state, s.Deleted)),
      },
      drafts: {
        name: "Drafts",
        icon: "📝",
        filter: {
          op: "or",
          conditions: [...containsAll(p.state, s.Draft), ...containsAll(p.state, s.Scheduled)],
        },
      },
      spam: {
        name: "Spam",
        icon: "⚠️",
        filter: and(...containsAll(p.state, s.Spam), ...lacks(p.state, s.Deleted)),
      },
      trash: { name: "Trash", icon: "🗑️", filter: and(...containsAll(p.state, s.Deleted)) },
    };
  for (const key of MAIL_FOLDER_KEYS) {
    if (parsed.some((v) => v.options.mailFolder === key)) continue;
    const byName = parsed.find((v) => !v.options.mailFolder && FOLDER_NAMES[key].test(v.name));
    if (byName) {
      byName.options = { ...byName.options, mailFolder: key };
      await db()
        .update(views)
        .set({
          optionsJson: byName.options as never,
          ...(key === "trash" && byName.name === "Deleted" ? { name: "Trash" } : {}),
          updatedAt: nowIso(),
        })
        .where(eq(views.id, byName.id));
      continue;
    }
    const spec = make[key];
    if (!spec) continue;
    const options = { openAs: "side" as const, hideFilterBar: true, mailFolder: key };
    const created = await createView({
      databaseId: m.databaseId,
      name: spec.name,
      layout: "table",
      actorId: m.userId,
      options: options as never,
    });
    await db()
      .update(views)
      .set({
        name: spec.name,
        icon: spec.icon,
        filterJson: spec.filter as never,
        sortsJson: [{ property: p.date, direction: "desc" }],
        visiblePropertiesJson: [p.subject, p.from, p.labels, p.date],
        optionsJson: options as never,
        updatedAt: nowIso(),
      })
      .where(eq(views.id, created.id));
  }
  // The starter "By label" board becomes Notion Mail's grouped list, unless it was changed.
  const byLabel = await first<{ id: string; layout: string; options_json: string | null }>(
    "SELECT id, layout, options_json FROM views WHERE database_id = ? AND name = 'By label' AND layout = 'board' LIMIT 1",
    [m.databaseId],
  );
  const boardOptions = byLabel?.options_json ? JSON.parse(byLabel.options_json) : null;
  if (byLabel && boardOptions?.colorColumns && boardOptions?.cardSize === "medium") {
    await db()
      .update(views)
      .set({
        layout: "table",
        filterJson: and(
          ...containsAll(p.state, s.Inbox),
          ...lacks(p.state, s.Deleted, s.Spam),
        ) as never,
        visiblePropertiesJson: [p.subject, p.from, p.labels, p.date],
        groupJson: { propertyId: p.labels, hideEmpty: true } as never,
        optionsJson: { openAs: "side", hideFilterBar: true } as never,
        updatedAt: nowIso(),
      })
      .where(eq(views.id, byLabel.id));
  }
  localSet(foldersKey(m.databaseId), true, CACHE_MS);
}

/** The member's Mail database if it has been set up; never creates one. */
export async function existingMailDatabase(userId: string): Promise<MailDb | null> {
  const cached = localGet<MailDb>(cacheKey(userId));
  if (cached) return cached;
  const home = await mailHome(userId);
  return home ? readMapping(home) : null;
}

/** The member's Mail database, created (or repaired) on first use. */
export async function ensureMailDatabase(userId: string): Promise<MailDb | null> {
  const cached = localGet<MailDb>(cacheKey(userId));
  if (cached) return cached;
  const home = await mailHome(userId);
  if (!home) return null;
  const mapping = readMapping(home);
  if (mapping) {
    const page = await first<{ archived_at: string | null; workspace_id: string }>(
      "SELECT archived_at, workspace_id FROM pages WHERE id = ?",
      [mapping.databaseId],
    );
    const props = new Set(
      (
        await all<{ id: string }>("SELECT id FROM properties WHERE database_id = ?", [
          mapping.databaseId,
        ])
      ).map((r) => r.id),
    );
    const intact =
      page &&
      !page.archived_at &&
      page.workspace_id === home.workspaceId &&
      ROLES.every((r) => !!mapping.prop[r.role]) &&
      Object.values(mapping.prop).every((id) => props.has(id));
    if (intact) {
      localSet(cacheKey(userId), mapping, CACHE_MS);
      localSet(isMailDbKey(mapping.databaseId), userId, CACHE_MS);
      return mapping;
    }
    const repaired = await provision(home, mapping);
    if (repaired.databaseId !== mapping.databaseId) await requeueBackfill(userId);
    return repaired;
  }
  // Only one request sets a member up: two tabs opening Mail at once would otherwise make two
  // databases. The claim lapses after a minute in case the request holding it died.
  const now = Date.now();
  const claimed = await db()
    .update(mailUsers)
    .set({ propsJson: { provisioning: String(now) }, updatedAt: nowIso() })
    .where(
      sql`${mailUsers.userId} = ${userId} AND ${mailUsers.databaseId} IS NULL AND (${mailUsers.propsJson} IS NULL OR CAST(json_extract(${mailUsers.propsJson}, '$.provisioning') AS INTEGER) < ${now - 60_000})`,
    )
    .returning({ userId: mailUsers.userId });
  if (!claimed.length) {
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const ready = await mailHome(userId);
      const mapping = ready ? readMapping(ready) : null;
      if (mapping) return mapping;
    }
    return null;
  }
  const created = await provision({ ...home, propsJson: null }, null);
  await requeueBackfill(userId);
  return created;
}

async function requeueBackfill(userId: string): Promise<void> {
  await run(
    "UPDATE mail_messages SET row_id = NULL WHERE account_id IN (SELECT id FROM mail_accounts WHERE user_id = ?)",
    [userId],
  );
  await run("UPDATE mail_drafts SET row_id = NULL WHERE user_id = ?", [userId]);
  await enqueue({ type: "mail_rows_backfill", userId });
}

/** Which member's Mail database this is, if it is one. Cheap: cached per isolate. */
export async function mailDbOwner(databaseId: string): Promise<string | null> {
  const hit = localGet<string | false>(isMailDbKey(databaseId));
  if (hit !== undefined) return hit || null;
  const row = await first<{ user_id: string }>(
    "SELECT user_id FROM mail_users WHERE database_id = ?",
    [databaseId],
  );
  localSet(isMailDbKey(databaseId), row?.user_id ?? false, CACHE_MS);
  return row?.user_id ?? null;
}

export const isMailDatabase = async (databaseId: string) => !!(await mailDbOwner(databaseId));

async function sourceOption(m: MailDb, account: Pick<AccountRecord, "id" | "address" | "color">) {
  const kept = m.source[account.id];
  if (kept) {
    const exists = await first<{ id: string }>(
      "SELECT id FROM select_options WHERE id = ? AND property_id = ?",
      [kept, m.prop.source],
    );
    if (exists) return kept;
  }
  const id = await upsertSelectOption({
    propertyId: m.prop.source,
    name: account.address,
    color: account.color,
  });
  m.source[account.id] = id;
  await saveMapping(m);
  return id;
}

// ── Mirroring: mail → rows ──────────────────────────────────────────────────────────────────

const rich = (text: string) => (text ? [{ type: "text", text, styles: {} }] : []);
const people = (list: { address: string; name?: string | null }[]) =>
  list.map((r) => (r.name ? `${r.name} <${r.address}>` : r.address)).join(", ");

type MsgRow = {
  id: string;
  thread_id: string;
  account_id: string;
  header_id: string | null;
  in_reply_to: string | null;
  from_address: string;
  from_name: string | null;
  to_json: string;
  cc_json: string;
  subject: string;
  snippet: string;
  sent_at: string;
  outgoing: number;
  unread: number;
  attachments_json: string;
  row_id: string | null;
};

type ThreadFlags = {
  id: string;
  user_id: string;
  subject: string;
  in_inbox: number;
  trashed: number;
  spam: number;
  starred: number;
  summary: string | null;
};

export function statesFor(
  m: Pick<MailDb, "state">,
  t: Pick<ThreadFlags, "in_inbox" | "trashed" | "spam" | "starred">,
  msg: Pick<MsgRow, "outgoing" | "unread">,
): string[] {
  const s = m.state;
  const out: string[] = [];
  const live = !t.trashed && !t.spam;
  if (t.trashed) out.push(s.Deleted);
  if (t.spam && !t.trashed) out.push(s.Spam);
  if (msg.outgoing) out.push(s.Sent);
  else if (live && t.in_inbox) out.push(s.Inbox);
  else if (live) out.push(s.Archived);
  if (msg.unread) out.push(s.Unread);
  if (t.starred) out.push(s.Starred);
  return out;
}

/** Brings every email of these threads into the member's Mail database. */
export async function mirrorThreads(threadIds: string[]): Promise<void> {
  for (const threadId of [...new Set(threadIds)]) await mirrorThread(threadId);
}

export async function mirrorThread(threadId: string): Promise<void> {
  const t = await first<ThreadFlags>(
    "SELECT id, user_id, subject, in_inbox, trashed, spam, starred, summary FROM mail_threads WHERE id = ?",
    [threadId],
  );
  if (!t) return;
  const m = await ensureMailDatabase(t.user_id);
  if (!m) return;
  const msgs = await all<MsgRow>(
    `SELECT id, thread_id, account_id, header_id, in_reply_to, from_address, from_name, to_json, cc_json,
            subject, snippet, sent_at, outgoing, unread, attachments_json, row_id
     FROM mail_messages WHERE thread_id = ? ORDER BY sent_at ASC`,
    [threadId],
  );
  if (!msgs.length) return;
  const labelIds = (
    await all<{ label_id: string }>("SELECT label_id FROM mail_thread_labels WHERE thread_id = ?", [
      threadId,
    ])
  ).map((r) => r.label_id);
  const labelOptions = new Set(
    (
      await all<{ id: string }>("SELECT id FROM select_options WHERE property_id = ?", [
        m.prop.labels,
      ])
    ).map((r) => r.id),
  );
  const accounts = new Map<string, AccountRecord>();
  const rowsByHeader = new Map<string, string>();
  for (const msg of msgs) {
    let account = accounts.get(msg.account_id);
    if (!account) {
      account = await db().query.mailAccounts.findFirst({
        where: (a, { eq: is }) => is(a.id, msg.account_id),
      });
      if (!account) continue;
      accounts.set(msg.account_id, account);
    }
    const to = JSON.parse(msg.to_json || "[]");
    const cc = JSON.parse(msg.cc_json || "[]");
    const parentRow =
      (msg.in_reply_to && rowsByHeader.get(msg.in_reply_to)) ||
      (msg.in_reply_to
        ? (
            await first<{ row_id: string | null }>(
              "SELECT row_id FROM mail_messages WHERE account_id = ? AND header_id = ? AND row_id IS NOT NULL LIMIT 1",
              [msg.account_id, msg.in_reply_to],
            )
          )?.row_id
        : null) ||
      null;
    const values: Record<string, unknown> = {
      [m.prop.subject]: rich(msg.subject || "(no subject)"),
      [m.prop.from]: rich(
        msg.outgoing
          ? `Me (${msg.from_address})`
          : formatRecipient({ address: msg.from_address, name: msg.from_name }),
      ),
      [m.prop.fromAddress]: msg.from_address,
      [m.prop.to]: rich(people(to)),
      [m.prop.cc]: rich(people(cc)),
      [m.prop.date]: { start: msg.sent_at, hasTime: true },
      [m.prop.labels]: labelIds.filter((id) => labelOptions.has(id)),
      [m.prop.state]: statesFor(m, t, msg),
      [m.prop.source]: await sourceOption(m, account),
      [m.prop.preview]: rich(msg.snippet),
      [m.prop.attachments]: JSON.parse(msg.attachments_json || "[]").some(
        (a: { inline?: boolean }) => !a.inline,
      ),
      [m.prop.summary]: rich(t.summary ?? ""),
      [m.prop.conversation]: rich(t.subject),
      ...(m.prop.thread ? { [m.prop.thread]: rich(t.id) } : {}),
      [m.prop.inReplyTo]: parentRow ? [parentRow] : [],
    };
    let rowId = msg.row_id;
    if (rowId) {
      const page = await first<{ archived_at: string | null; database_id: string | null }>(
        "SELECT archived_at, database_id FROM pages WHERE id = ?",
        [rowId],
      );
      if (!page || page.database_id !== m.databaseId) rowId = null;
      else if (page.archived_at) {
        // The member deleted the page: that is deleting the email.
        if (!t.trashed) {
          await run("UPDATE mail_threads SET trashed = 1, updated_at = ? WHERE id = ?", [
            nowIso(),
            t.id,
          ]);
          t.trashed = 1;
        }
        if (msg.header_id) rowsByHeader.set(msg.header_id, rowId);
        continue;
      }
    }
    if (rowId) {
      await updateRowValues(rowId, values, t.user_id, { source: "mail" });
    } else {
      const row = await createRow({
        databaseId: m.databaseId,
        values,
        actorId: t.user_id,
        skipQuota: true,
      });
      rowId = row.id;
      await run("UPDATE mail_messages SET row_id = ? WHERE id = ?", [rowId, msg.id]);
    }
    if (msg.header_id) rowsByHeader.set(msg.header_id, rowId);
  }
}

/** A draft (or scheduled message) is a page too, tagged Draft or Scheduled. */
export async function mirrorDraft(draftId: string): Promise<void> {
  const d = await db().query.mailDrafts.findFirst({ where: (x, { eq: is }) => is(x.id, draftId) });
  if (!d) return;
  const m = await ensureMailDatabase(d.userId);
  if (!m) return;
  const account = d.accountId
    ? await db().query.mailAccounts.findFirst({ where: (a, { eq: is }) => is(a.id, d.accountId!) })
    : null;
  const parent = d.replyToMessageId
    ? await first<{ row_id: string | null }>("SELECT row_id FROM mail_messages WHERE id = ?", [
        d.replyToMessageId,
      ])
    : null;
  const values: Record<string, unknown> = {
    [m.prop.subject]: rich(d.subject || "(no subject)"),
    [m.prop.from]: rich(account ? `Me (${account.address})` : "Me"),
    [m.prop.to]: rich(people(d.toJson as never)),
    [m.prop.cc]: rich(people(d.ccJson as never)),
    [m.prop.date]: { start: d.sendAt ?? d.updatedAt, hasTime: true },
    [m.prop.state]: [d.sendAt && d.sendState === "scheduled" ? m.state.Scheduled : m.state.Draft],
    [m.prop.source]: account ? await sourceOption(m, account) : null,
    [m.prop.preview]: rich(draftPreview(d.blocksJson)),
    [m.prop.inReplyTo]: parent?.row_id ? [parent.row_id] : [],
  };
  let rowId = d.rowId;
  if (rowId) {
    const page = await first<{ archived_at: string | null; database_id: string | null }>(
      "SELECT archived_at, database_id FROM pages WHERE id = ?",
      [rowId],
    );
    if (!page || page.archived_at || page.database_id !== m.databaseId) rowId = null;
  }
  if (rowId) await updateRowValues(rowId, values, d.userId, { source: "mail" });
  else {
    const row = await createRow({
      databaseId: m.databaseId,
      values,
      actorId: d.userId,
      skipQuota: true,
    });
    await run("UPDATE mail_drafts SET row_id = ? WHERE id = ?", [row.id, d.id]);
  }
}

function draftPreview(blocks: unknown[]): string {
  const out: string[] = [];
  const walk = (list: unknown[]) => {
    for (const b of list as { content?: unknown; children?: unknown[] }[]) {
      if (Array.isArray(b?.content))
        out.push((b.content as { text?: string }[]).map((c) => c?.text ?? "").join(""));
      if (Array.isArray(b?.children)) walk(b.children);
      if (out.join(" ").length > 200) return;
    }
  };
  walk(Array.isArray(blocks) ? blocks : []);
  return out.join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** A sent or discarded draft's page goes to the trash with it. */
export async function dropDraftRow(rowId: string | null, userId: string): Promise<void> {
  if (!rowId) return;
  await deleteRows([rowId], userId).catch(() => {});
}

export async function removeRowsOfAccount(account: AccountRecord): Promise<void> {
  const rows = await all<{ row_id: string }>(
    "SELECT row_id FROM mail_messages WHERE account_id = ? AND row_id IS NOT NULL",
    [account.id],
  );
  for (const slice of chunked(
    rows.map((r) => r.row_id),
    50,
  ))
    await deleteRows(slice, account.userId).catch(() => {});
  const m = await ensureMailDatabase(account.userId);
  const option = m?.source[account.id];
  if (m && option) {
    await deleteSelectOption(option, m.prop.source).catch(() => {});
    delete m.source[account.id];
    await saveMapping(m);
  }
}

/** Queue: rows for emails that have none yet (first setup, or a new home). 40 at a time. */
export async function backfillRows(userId: string): Promise<void> {
  const threads = await all<{ thread_id: string }>(
    `SELECT DISTINCT m.thread_id FROM mail_messages m JOIN mail_accounts a ON a.id = m.account_id
     WHERE a.user_id = ? AND m.row_id IS NULL ORDER BY m.sent_at DESC LIMIT 40`,
    [userId],
  );
  await mirrorThreads(threads.map((t) => t.thread_id));
  const drafts = await all<{ id: string }>(
    "SELECT id FROM mail_drafts WHERE user_id = ? AND row_id IS NULL LIMIT 20",
    [userId],
  );
  for (const d of drafts) await mirrorDraft(d.id);
  if (threads.length === 40)
    await enqueue({ type: "mail_rows_backfill", userId, force: true } as never);
}

/** Mail follows the person: the home moves when they leave the workspace it was in. */
export async function moveMailHome(userId: string, workspaceId: string): Promise<string> {
  const now = nowIso();
  await run(
    "UPDATE mail_users SET workspace_id = ?, database_id = NULL, props_json = NULL, updated_at = ? WHERE user_id = ?",
    [workspaceId, now, userId],
  );
  for (const table of [
    "mail_accounts",
    "mail_threads",
    "mail_labels",
    "mail_views",
    "mail_snippets",
    "mail_drafts",
    "mail_contacts",
  ])
    await run(`UPDATE ${table} SET workspace_id = ? WHERE user_id = ?`, [workspaceId, userId]);
  localDelete(cacheKey(userId));
  await requeueBackfill(userId);
  return workspaceId;
}

// ── Labels are the Labels property's options ────────────────────────────────────────────────

/** Keeps `mail_labels` (descriptions, Auto) in step with the Labels options, which are the truth. */
export async function reconcileLabels(userId: string, workspaceId: string): Promise<void> {
  const m = await existingMailDatabase(userId);
  if (!m) return;
  const options = await all<{ id: string; name: string; color: string; sort_index: number }>(
    "SELECT id, name, color, sort_index FROM select_options WHERE property_id = ? ORDER BY sort_index",
    [m.prop.labels],
  );
  const labels = await all<{ id: string; name: string; color: string; position: number }>(
    "SELECT id, name, color, position FROM mail_labels WHERE user_id = ? AND workspace_id = ?",
    [userId, workspaceId],
  );
  const byId = new Map(labels.map((l) => [l.id, l]));
  const now = nowIso();
  for (const [i, o] of options.entries()) {
    const l = byId.get(o.id);
    if (!l)
      await run(
        `INSERT INTO mail_labels (id, workspace_id, user_id, name, color, auto, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [o.id, workspaceId, userId, o.name, o.color, i, now, now],
      );
    else if (l.name !== o.name || l.color !== o.color || l.position !== i)
      await run(
        "UPDATE mail_labels SET name = ?, color = ?, position = ?, updated_at = ? WHERE id = ?",
        [o.name, o.color, i, now, o.id],
      );
  }
  const live = new Set(options.map((o) => o.id));
  const gone = labels.filter((l) => !live.has(l.id)).map((l) => l.id);
  for (const slice of chunked(gone)) {
    await run(`DELETE FROM mail_thread_labels WHERE label_id IN (${placeholders(slice)})`, slice);
    await run(`DELETE FROM mail_labels WHERE id IN (${placeholders(slice)})`, slice);
  }
}

/** A new label is a new Labels option; its id is the label's id. */
export async function createLabelOption(
  userId: string,
  name: string,
  color: string,
): Promise<string> {
  const m = await ensureMailDatabase(userId);
  if (!m) throw new Error("Mail isn’t set up");
  return upsertSelectOption({ propertyId: m.prop.labels, name, color });
}

export async function updateLabelOption(
  userId: string,
  id: string,
  patch: { name?: string; color?: string },
): Promise<void> {
  const m = await ensureMailDatabase(userId);
  if (m) await upsertSelectOption({ propertyId: m.prop.labels, id, ...patch });
}

export async function deleteLabelOption(userId: string, id: string): Promise<void> {
  const m = await ensureMailDatabase(userId);
  if (m) await deleteSelectOption(id, m.prop.labels);
}

// ── Rows → mail: an edit on a page is an action on that email ──────────────────────────────

export async function onMailRowEdited(
  databaseId: string,
  pageId: string,
  changed: Record<string, unknown>,
  actorId: string | null,
): Promise<void> {
  const owner = await mailDbOwner(databaseId);
  if (!owner) return;
  const m = await ensureMailDatabase(owner);
  if (!m) return;
  const msg = await first<{ id: string; thread_id: string; unread: number }>(
    "SELECT id, thread_id, unread FROM mail_messages WHERE row_id = ?",
    [pageId],
  );
  if (!msg) return;
  const thread = await first<{
    workspace_id: string;
    user_id: string;
    in_inbox: number;
    trashed: number;
    spam: number;
    starred: number;
  }>(
    "SELECT workspace_id, user_id, in_inbox, trashed, spam, starred FROM mail_threads WHERE id = ?",
    [msg.thread_id],
  );
  if (!thread) return;
  const patch: ThreadPatch = {};

  if (m.prop.state in changed) {
    const now = new Set((changed[m.prop.state] as string[] | null) ?? []);
    const has = (s: MailState) => now.has(m.state[s]);
    if (has("Deleted") !== !!thread.trashed) patch.trashed = has("Deleted");
    if (has("Spam") !== !!thread.spam) patch.spam = has("Spam");
    if (has("Starred") !== !!thread.starred) patch.starred = has("Starred");
    if (has("Unread") !== !!msg.unread) patch.unread = has("Unread");
    if (!patch.trashed && !patch.spam) {
      if (has("Inbox") && !thread.in_inbox) patch.inInbox = true;
      else if ((has("Archived") || !has("Inbox")) && thread.in_inbox && !has("Sent"))
        patch.inInbox = false;
    }
  }
  if (m.prop.labels in changed) {
    const now = new Set((changed[m.prop.labels] as string[] | null) ?? []);
    const before = new Set(
      (
        await all<{ label_id: string }>(
          "SELECT label_id FROM mail_thread_labels WHERE thread_id = ?",
          [msg.thread_id],
        )
      ).map((r) => r.label_id),
    );
    // A label typed straight into the cell is a new option: make it a label.
    await reconcileLabels(owner, thread.workspace_id);
    const add = [...now].filter((id) => !before.has(id));
    const remove = [...before].filter((id) => !now.has(id));
    if (add.length) patch.addLabelIds = add;
    if (remove.length) patch.removeLabelIds = remove;
  }
  if (!Object.keys(patch).length) return;
  const { patchThreads } = await import("./threads");
  await patchThreads(
    { workspaceId: thread.workspace_id, userId: thread.user_id },
    [msg.thread_id],
    patch,
    { actorId: actorId ?? owner },
  );
}

/**
 * One-off repair, once per member: splits conversations the old subject-and-sender rule merged
 * (`splitMisjoinedThreads`) and re-mirrors recent conversations so every row carries its
 * conversation's id. Runs in slices of 40 threads.
 */
export async function rethreadMail(userId: string, offset = 0): Promise<void> {
  const m = await ensureMailDatabase(userId);
  if (!m) return;
  if (offset === 0) {
    const { splitMisjoinedThreads } = await import("./store");
    const touched = await splitMisjoinedThreads(userId);
    await mirrorThreads(touched);
  }
  const slice = await all<{ id: string }>(
    "SELECT id FROM mail_threads WHERE user_id = ? ORDER BY last_message_at DESC LIMIT 40 OFFSET ?",
    [userId, offset],
  );
  await mirrorThreads(slice.map((t) => t.id));
  if (slice.length === 40 && offset < 400) {
    await enqueue({ type: "mail_rethread", userId, offset: offset + 40 });
    return;
  }
  const fresh = await ensureMailDatabase(userId);
  if (fresh) {
    fresh.meta = { ...(fresh.meta ?? {}), rethread: "1" };
    await saveMapping(fresh);
  }
}

/** Queues the repair above when this member hasn't had it yet. */
export async function maybeRethread(m: MailDb): Promise<void> {
  if (m.meta?.rethread) return;
  const key = `mailrethread:${m.userId}`;
  if (localGet<boolean>(key)) return;
  localSet(key, true, 30 * 60_000);
  await enqueue({ type: "mail_rethread", userId: m.userId, offset: 0 });
}
