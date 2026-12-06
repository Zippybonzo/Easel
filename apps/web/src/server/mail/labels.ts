import { badRequest, conflict, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { LABEL_COLORS } from "@/lib/mail/types";
import type {
  ContactDTO,
  DraftDTO,
  DraftInput,
  LabelDTO,
  LabelInput,
  SnippetDTO,
  SnippetInput,
  ViewDTO,
  ViewFilter,
  ViewInput,
} from "@/lib/mail/types";
import { DEFAULT_COLUMNS } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, asc, desc, eq } from "drizzle-orm";
import { all, db, run } from "../db/client";
import { mailDrafts, mailLabels, mailSnippets, mailViews } from "../db/schema";
import {
  createLabelOption,
  deleteLabelOption,
  dropDraftRow,
  mirrorDraft,
  reconcileLabels,
  updateLabelOption,
} from "./database";
import { type MailCtx, countThreads } from "./store";

/** Labels, views, snippets, drafts and contacts: the member's own organisation of their mail. */

const mine = (t: { workspaceId: any; userId: any }, ctx: MailCtx) =>
  and(eq(t.workspaceId, ctx.workspaceId), eq(t.userId, ctx.userId));

const colour = (c: string | undefined) =>
  c && (LABEL_COLORS as readonly string[]).includes(c) ? c : "gray";

// ── Labels ──────────────────────────────────────────────────────────────────

export async function listLabels(ctx: MailCtx): Promise<LabelDTO[]> {
  // The Labels property's options are the labels: pick up any made or renamed on the database.
  await reconcileLabels(ctx.userId, ctx.workspaceId);
  const rows = await db()
    .select()
    .from(mailLabels)
    .where(mine(mailLabels, ctx))
    .orderBy(asc(mailLabels.position), asc(mailLabels.createdAt));
  const counts = await all<{ label_id: string; n: number }>(
    `SELECT tl.label_id, COUNT(*) AS n FROM mail_thread_labels tl
     JOIN mail_threads t ON t.id = tl.thread_id
     WHERE t.workspace_id = ? AND t.user_id = ? AND t.trashed = 0 AND t.spam = 0 GROUP BY tl.label_id`,
    [ctx.workspaceId, ctx.userId],
  );
  const byId = new Map(counts.map((c) => [c.label_id, c.n]));
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    description: l.description,
    auto: !!l.auto,
    count: byId.get(l.id) ?? 0,
  }));
}

function cleanLabel(input: LabelInput) {
  const name = input.name?.trim().slice(0, 60);
  if (!name) throw badRequest("Give the label a name");
  const description = input.description?.trim().slice(0, 2000) || null;
  const auto = !!input.auto;
  if (auto && !description)
    throw badRequest("Say what belongs in an Auto label so the AI can file it");
  return { name, description, auto: auto ? 1 : 0, color: colour(input.color) };
}

export async function createLabel(ctx: MailCtx, input: LabelInput): Promise<string> {
  const clean = cleanLabel(input);
  const now = nowIso();
  const taken = await db()
    .select({ id: mailLabels.id })
    .from(mailLabels)
    .where(and(mine(mailLabels, ctx), eq(mailLabels.name, clean.name)))
    .get();
  if (taken) throw conflict("You already have a label with that name");
  // A label is an option of the Mail database's Labels property, and shares its id.
  const id = await createLabelOption(ctx.userId, clean.name, clean.color);
  const position = (await db().select().from(mailLabels).where(mine(mailLabels, ctx))).length;
  try {
    await db()
      .insert(mailLabels)
      .values({ id, ...ctx, ...clean, position, createdAt: now, updatedAt: now });
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message)))
      throw conflict("You already have a label with that name");
    throw e;
  }
  return id;
}

export async function updateLabel(
  ctx: MailCtx,
  id: string,
  input: Partial<LabelInput>,
): Promise<void> {
  const existing = await db()
    .select()
    .from(mailLabels)
    .where(and(eq(mailLabels.id, id), mine(mailLabels, ctx)))
    .get();
  if (!existing) throw notFound("Label not found");
  const clean = cleanLabel({
    name: input.name ?? existing.name,
    color: input.color ?? existing.color,
    description: input.description === undefined ? existing.description : input.description,
    auto: input.auto ?? !!existing.auto,
  });
  try {
    await db()
      .update(mailLabels)
      .set({ ...clean, updatedAt: nowIso() })
      .where(eq(mailLabels.id, id));
    if (clean.name !== existing.name || clean.color !== existing.color)
      await updateLabelOption(ctx.userId, id, { name: clean.name, color: clean.color });
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message)))
      throw conflict("You already have a label with that name");
    throw e;
  }
}

export async function deleteLabel(ctx: MailCtx, id: string): Promise<void> {
  const existing = await db()
    .select()
    .from(mailLabels)
    .where(and(eq(mailLabels.id, id), mine(mailLabels, ctx)))
    .get();
  if (!existing) return;
  await deleteLabelOption(ctx.userId, id);
  await run("DELETE FROM mail_thread_labels WHERE label_id = ?", [id]);
  await db().delete(mailLabels).where(eq(mailLabels.id, id));
}

// ── Views ───────────────────────────────────────────────────────────────────

const FOLDERS = ["inbox", "starred", "sent", "drafts", "archive", "spam", "trash", "all"] as const;

export function cleanFilter(raw: Partial<ViewFilter> | undefined): ViewFilter {
  const f = raw ?? {};
  const ids = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 20) : undefined;
  return {
    folder: (FOLDERS as readonly string[]).includes(f.folder as string)
      ? (f.folder as ViewFilter["folder"])
      : "inbox",
    ...(typeof f.accountId === "string" && f.accountId ? { accountId: f.accountId } : {}),
    ...(ids(f.labelIds)?.length ? { labelIds: ids(f.labelIds) } : {}),
    ...(ids(f.notLabelIds)?.length ? { notLabelIds: ids(f.notLabelIds) } : {}),
    ...(f.unread ? { unread: true } : {}),
    ...(f.starred ? { starred: true } : {}),
    ...(f.hasAttachment ? { hasAttachment: true } : {}),
    ...(typeof f.from === "string" && f.from.trim() ? { from: f.from.trim().slice(0, 120) } : {}),
    ...(typeof f.q === "string" && f.q.trim() ? { q: f.q.trim().slice(0, 200) } : {}),
  };
}

const COLUMNS = ["from", "subject", "labels", "account", "received", "status"];
const toView = (v: typeof mailViews.$inferSelect, count = 0, unread = 0): ViewDTO => ({
  id: v.id,
  name: v.name,
  icon: v.icon,
  layout: v.layout === "table" ? "table" : "list",
  filter: cleanFilter(v.filterJson as Partial<ViewFilter>),
  sort: v.sort === "oldest" ? "oldest" : "newest",
  group: (["none", "label", "account", "sender", "day"].includes(v.groupBy)
    ? v.groupBy
    : "none") as ViewDTO["group"],
  columns: ((v.columnsJson ?? DEFAULT_COLUMNS) as string[]).filter((c) =>
    COLUMNS.includes(c),
  ) as ViewDTO["columns"],
  count,
  unread,
});

export async function listViews(ctx: MailCtx): Promise<ViewDTO[]> {
  const rows = await db()
    .select()
    .from(mailViews)
    .where(mine(mailViews, ctx))
    .orderBy(asc(mailViews.position), asc(mailViews.createdAt));
  return Promise.all(
    rows.map(async (v) => {
      const { count, unread } = await countThreads(
        ctx,
        cleanFilter(v.filterJson as Partial<ViewFilter>),
      );
      return toView(v, count, unread);
    }),
  );
}

export async function getView(ctx: MailCtx, id: string): Promise<ViewDTO | null> {
  const row = await db()
    .select()
    .from(mailViews)
    .where(and(eq(mailViews.id, id), mine(mailViews, ctx)))
    .get();
  return row ? toView(row) : null;
}

function viewValues(input: ViewInput) {
  const name = input.name?.trim().slice(0, 60);
  if (!name) throw badRequest("Give the view a name");
  const columns = (input.columns ?? DEFAULT_COLUMNS).filter((c) => COLUMNS.includes(c));
  return {
    name,
    icon: input.icon?.slice(0, 16) || null,
    layout: input.layout === "table" ? "table" : "list",
    filterJson: cleanFilter(input.filter) as Record<string, unknown>,
    sort: input.sort === "oldest" ? "oldest" : "newest",
    groupBy: ["label", "account", "sender", "day"].includes(input.group ?? "")
      ? (input.group as string)
      : "none",
    columnsJson: columns.length ? columns : DEFAULT_COLUMNS,
  };
}

export async function createView(ctx: MailCtx, input: ViewInput): Promise<ViewDTO> {
  const id = newId();
  const now = nowIso();
  const position = (await db().select().from(mailViews).where(mine(mailViews, ctx))).length;
  await db()
    .insert(mailViews)
    .values({ id, ...ctx, ...viewValues(input), position, createdAt: now, updatedAt: now });
  return (await getView(ctx, id))!;
}

export async function updateView(ctx: MailCtx, id: string, input: ViewInput): Promise<ViewDTO> {
  if (!(await getView(ctx, id))) throw notFound("View not found");
  await db()
    .update(mailViews)
    .set({ ...viewValues(input), updatedAt: nowIso() })
    .where(eq(mailViews.id, id));
  return (await getView(ctx, id))!;
}

export async function deleteView(ctx: MailCtx, id: string): Promise<void> {
  await db()
    .delete(mailViews)
    .where(and(eq(mailViews.id, id), mine(mailViews, ctx)));
}

// ── Snippets ────────────────────────────────────────────────────────────────

const toSnippet = (s: typeof mailSnippets.$inferSelect): SnippetDTO => ({
  id: s.id,
  name: s.name,
  subject: s.subject,
  blocks: s.blocksJson,
});

export async function listSnippets(ctx: MailCtx): Promise<SnippetDTO[]> {
  const rows = await db()
    .select()
    .from(mailSnippets)
    .where(mine(mailSnippets, ctx))
    .orderBy(asc(mailSnippets.position), asc(mailSnippets.createdAt));
  return rows.map(toSnippet);
}

export async function saveSnippet(
  ctx: MailCtx,
  input: SnippetInput,
  id?: string,
): Promise<SnippetDTO> {
  const name = input.name?.trim().slice(0, 80);
  if (!name) throw badRequest("Give the snippet a name");
  if (!Array.isArray(input.blocks)) throw badRequest("A snippet needs some content");
  const now = nowIso();
  const values = {
    name,
    subject: input.subject?.trim().slice(0, 200) || null,
    blocksJson: input.blocks,
    updatedAt: now,
  };
  if (id) {
    const hit = await db()
      .select()
      .from(mailSnippets)
      .where(and(eq(mailSnippets.id, id), mine(mailSnippets, ctx)))
      .get();
    if (!hit) throw notFound("Snippet not found");
    await db().update(mailSnippets).set(values).where(eq(mailSnippets.id, id));
    return toSnippet({ ...hit, ...values });
  }
  const created = {
    id: newId(),
    ...ctx,
    ...values,
    position: (await listSnippets(ctx)).length,
    createdAt: now,
  };
  await db().insert(mailSnippets).values(created);
  return toSnippet(created);
}

export async function deleteSnippet(ctx: MailCtx, id: string): Promise<void> {
  await db()
    .delete(mailSnippets)
    .where(and(eq(mailSnippets.id, id), mine(mailSnippets, ctx)));
}

// ── Drafts ──────────────────────────────────────────────────────────────────

export const toDraft = (d: typeof mailDrafts.$inferSelect): DraftDTO => ({
  id: d.id,
  accountId: d.accountId,
  threadId: d.threadId,
  replyToMessageId: d.replyToMessageId,
  to: d.toJson as DraftDTO["to"],
  cc: d.ccJson as DraftDTO["cc"],
  bcc: d.bccJson as DraftDTO["bcc"],
  subject: d.subject,
  blocks: d.blocksJson,
  attachments: d.attachmentsJson ?? [],
  sendAt: d.sendAt,
  sendState: (d.sendState as DraftDTO["sendState"]) ?? null,
  sendError: d.sendError,
  updatedAt: d.updatedAt,
});

export async function listDrafts(ctx: MailCtx): Promise<DraftDTO[]> {
  const rows = await db()
    .select()
    .from(mailDrafts)
    .where(mine(mailDrafts, ctx))
    .orderBy(desc(mailDrafts.updatedAt))
    .limit(100);
  return rows.map(toDraft);
}

export const countDrafts = async (ctx: MailCtx) =>
  (await db().select({ id: mailDrafts.id }).from(mailDrafts).where(mine(mailDrafts, ctx))).length;

/** Creates or updates a draft. The id comes from the client so autosave needs no round trip. */
export async function saveDraft(ctx: MailCtx, id: string, input: DraftInput): Promise<DraftDTO> {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw badRequest("Invalid draft id");
  const now = nowIso();
  const existing = await db().select().from(mailDrafts).where(eq(mailDrafts.id, id)).get();
  if (existing && (existing.userId !== ctx.userId || existing.workspaceId !== ctx.workspaceId))
    throw notFound("Draft not found");
  const values = {
    accountId: input.accountId ?? null,
    threadId: input.threadId ?? null,
    replyToMessageId: input.replyToMessageId ?? null,
    toJson: (input.to ?? []).slice(0, 50),
    ccJson: (input.cc ?? []).slice(0, 50),
    bccJson: (input.bcc ?? []).slice(0, 50),
    subject: (input.subject ?? "").slice(0, 300),
    blocksJson: Array.isArray(input.blocks) ? input.blocks : [],
    ...(input.attachments !== undefined
      ? {
          attachmentsJson: input.attachments.slice(0, 20).map((a) => ({
            fileId: String(a.fileId),
            name: String(a.name).slice(0, 200),
            size: Number(a.size) || 0,
            type: String(a.type || "application/octet-stream").slice(0, 120),
          })),
        }
      : {}),
    updatedAt: now,
  };
  if (existing) await db().update(mailDrafts).set(values).where(eq(mailDrafts.id, id));
  else
    await db()
      .insert(mailDrafts)
      .values({ id, ...ctx, ...values, createdAt: now });
  // Drafts are pages in the Mail database too (State: Draft).
  await mirrorDraft(id);
  return toDraft({
    ...(existing ?? {
      id,
      ...ctx,
      createdAt: now,
      rowId: null,
      sendAt: null,
      sendState: null,
      sendError: null,
      attachmentsJson: null,
    }),
    ...values,
  });
}

export async function deleteDraft(ctx: MailCtx, id: string): Promise<void> {
  const existing = await db()
    .select()
    .from(mailDrafts)
    .where(and(eq(mailDrafts.id, id), mine(mailDrafts, ctx)))
    .get();
  if (!existing) return;
  await db().delete(mailDrafts).where(eq(mailDrafts.id, id));
  await dropDraftRow(existing.rowId, ctx.userId);
}

// ── Contacts ────────────────────────────────────────────────────────────────

/**
 * People to address mail to, best first: those the member writes to most (and lately), then those
 * who write to them. A name or address that starts with what was typed beats one containing it.
 * With nothing typed, the people written to most.
 */
export async function searchContacts(ctx: MailCtx, q: string): Promise<ContactDTO[]> {
  // D1 caps LIKE patterns (about 50 bytes): a long query is cut, never sent whole.
  const typed = q
    .trim()
    .slice(0, 30)
    .replace(/[\\%_]/g, "\\$&");
  const term = `%${typed}%`;
  const prefix = `${typed}%`;
  const word = `% ${typed}%`;
  const contacts = await all<ContactDTO>(
    `SELECT address, name, sent FROM mail_contacts WHERE workspace_id = ? AND user_id = ?
       AND (address LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')
       ${typed ? "" : "AND sent > 0"}
     ORDER BY (address LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\') DESC,
       (sent * 4 + uses) DESC, last_at DESC
     LIMIT 8`,
    [ctx.workspaceId, ctx.userId, term, term, prefix, prefix, word],
  );
  // People in the member's workspace: their pictures, and (when typing) them as people to write
  // to even before any mail has passed between you.
  const members = await all<{ email: string; name: string; avatar_url: string | null }>(
    `SELECT lower(u.email) AS email, COALESCE(u.global_name, u.username) AS name, u.avatar_url
       FROM workspace_members m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? AND m.status = 'active' AND u.email IS NOT NULL AND u.id <> ?
        AND (${typed ? "(u.email LIKE ? ESCAPE '\\' OR u.global_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')" : "1"}
             OR lower(u.email) IN (${contacts.map(() => "?").join(",") || "''"}))
      LIMIT 40`,
    [
      ctx.workspaceId,
      ctx.userId,
      ...(typed ? [term, term, term] : []),
      ...contacts.map((c) => c.address.toLowerCase()),
    ],
  );
  const byEmail = new Map(members.map((m) => [m.email, m]));
  const out: ContactDTO[] = contacts.map((c) => ({
    ...c,
    avatarUrl: byEmail.get(c.address.toLowerCase())?.avatar_url ?? null,
  }));
  if (typed)
    for (const m of members) {
      if (out.length >= 8) break;
      if (out.some((c) => c.address.toLowerCase() === m.email)) continue;
      out.push({ address: m.email, name: m.name, sent: 0, avatarUrl: m.avatar_url });
    }
  return out;
}

/**
 * Puts the member's labels in this order (ids not theirs are ignored). Labels are the options of
 * the Mail database's Labels property, so the options move too: that order is the one kept.
 */
export async function reorderLabels(ctx: MailCtx, ids: string[]): Promise<void> {
  const now = nowIso();
  const { existingMailDatabase } = await import("./database");
  const m = await existingMailDatabase(ctx.userId);
  for (const [index, id] of ids.entries()) {
    await db()
      .update(mailLabels)
      .set({ position: index, updatedAt: now })
      .where(and(eq(mailLabels.id, id), mine(mailLabels, ctx)));
    if (m)
      await run("UPDATE select_options SET sort_index = ? WHERE id = ? AND property_id = ?", [
        (index + 1) * 1024,
        id,
        m.prop.labels,
      ]);
  }
}
