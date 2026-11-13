import type { PropertyDTO } from "@/database/types";
import { notFound } from "@/lib/errors";
import { all, first } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { usersWhoCanView } from "../db/queries/comments";
import { workspaceOfPage } from "../db/queries/lookup";
import { sessionUserById } from "../files";
import { filterVisiblePageIds } from "../permissions/resolve";
import { enqueue } from "../queue/producer";
import type { Job } from "../queue/types";
import { activeMemberIds } from "../tenancy/workspaces";
import {
  ACCESS_REQUEST_REPEAT_WINDOW_MS,
  ASSIGN_DELAY_SECONDS,
  ASSIGN_REPEAT_WINDOW_MS,
  MENTION_DELAY_SECONDS,
  MENTION_REPEAT_WINDOW_MS,
  SHARE_REPEAT_WINDOW_MS,
  accessRequestRepeatKey,
  addedAssignees,
  assignRepeatKey,
  findMention,
  holdsPerson,
  mentionRepeatKey,
  mentionedUserIds,
  rowTitlesSnippet,
  shareRepeatKey,
} from "./deferred";

type NotifyJob = Extract<Job, { type: "notify" }>;

/** One row's newly added assignees, collected by `updateRowValues`. */
export type RowAssignments = { rowId: string; added: Map<string, string[]> };

/** The stored values of a row's person properties that `values` is about to change. */
export async function personValuesBefore(
  pageId: string,
  values: Record<string, unknown>,
  props: Map<string, PropertyDTO>,
): Promise<Record<string, unknown> | null> {
  const ids = Object.keys(values).filter((id) => props.get(id)?.type === "person");
  if (!ids.length) return null;
  const out: Record<string, unknown> = {};
  for (const r of await all<{ property_id: string; value_json: string | null }>(
    `SELECT property_id, value_json FROM property_values WHERE page_id = ? AND property_id IN (${placeholders(ids)})`,
    [pageId, ...ids],
  ))
    out[r.property_id] = r.value_json ? JSON.parse(r.value_json) : null;
  return out;
}

export function rowAssignments(
  rowId: string,
  props: Map<string, PropertyDTO>,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  actorId: string,
): RowAssignments | null {
  if (!before) return null;
  const added = addedAssignees(props.values(), before, after, actorId);
  return added.size ? { rowId, added } : null;
}

/**
 * Queues one "assigned" notification per person across every row they were added to, for
 * the rows they can open. Each waits ASSIGN_DELAY_SECONDS and is dropped if they have been
 * unassigned by then (`prepareDeferredNotify`).
 */
export async function queueAssignments(
  actorId: string,
  rows: RowAssignments[],
  props: Map<string, PropertyDTO>,
): Promise<void> {
  const byPerson = new Map<string, { rowIds: string[]; propertyIds: Set<string> }>();
  for (const row of rows)
    for (const [userId, propertyIds] of row.added) {
      const entry = byPerson.get(userId) ?? { rowIds: [], propertyIds: new Set<string>() };
      entry.rowIds.push(row.rowId);
      for (const id of propertyIds) entry.propertyIds.add(id);
      byPerson.set(userId, entry);
    }
  for (const [userId, entry] of byPerson) {
    const viewer = await sessionUserById(userId);
    if (!viewer) continue;
    const visible = await filterVisiblePageIds(viewer, entry.rowIds);
    const rowIds = entry.rowIds.filter((id) => visible.has(id));
    if (!rowIds.length) continue;
    const names = [...entry.propertyIds].map((id) => props.get(id)?.name).filter(Boolean);
    await enqueue(
      {
        type: "notify",
        userId,
        kind: "assigned",
        pageId: rowIds[0]!,
        actorId,
        payload: {
          rowIds: rowIds.slice(0, 200),
          propertyIds: [...entry.propertyIds],
          snippet: names.join(", "),
        },
      },
      ASSIGN_DELAY_SECONDS,
    );
  }
}

/**
 * Queues a notification for a person picked from the editor's `@` menu. The page's document
 * lives in its Durable Object, so the mention cannot be checked yet: the job waits
 * MENTION_DELAY_SECONDS and then looks for it in the stored snapshot.
 */
export async function queuePageMention(input: {
  pageId: string;
  actorId: string;
  userId: string;
  blockId: string;
}): Promise<boolean> {
  if (input.userId === input.actorId) return false;
  const workspaceId = await workspaceOfPage(input.pageId);
  if (!workspaceId) throw notFound("Page not found");
  if (!(await activeMemberIds(workspaceId, [input.userId])).has(input.userId))
    throw notFound("That person is not a member of this workspace");
  if (!(await usersWhoCanView(input.pageId, [input.userId])).has(input.userId)) return false;
  await enqueue(
    {
      type: "notify",
      userId: input.userId,
      kind: "mention",
      pageId: input.pageId,
      workspaceId,
      actorId: input.actorId,
      payload: { source: "page", blockId: input.blockId },
    },
    MENTION_DELAY_SECONDS,
  );
  return true;
}

/** People around a page, for ranking person pickers: who is mentioned or commenting, and who it's shared with. */
export async function pagePeople(
  pageId: string,
): Promise<{ involved: string[]; sharedWith: string[] }> {
  const [doc, commenters, shares] = await Promise.all([
    first<{ snapshot_json: string | null }>(
      "SELECT snapshot_json FROM page_documents WHERE page_id = ?",
      [pageId],
    ),
    all<{ author_id: string }>(
      "SELECT DISTINCT author_id FROM comments WHERE page_id = ? AND deleted_at IS NULL",
      [pageId],
    ),
    all<{ subject_id: string }>(
      "SELECT DISTINCT subject_id FROM page_shares WHERE page_id = ? AND subject_type = 'user'",
      [pageId],
    ),
  ]);
  let mentioned: string[] = [];
  try {
    mentioned = doc?.snapshot_json ? mentionedUserIds(JSON.parse(doc.snapshot_json)) : [];
  } catch {}
  return {
    involved: [...new Set([...mentioned, ...commenters.map((c) => c.author_id)])],
    sharedWith: shares.map((s) => s.subject_id),
  };
}

export type ReadyNotify = { job: NotifyJob; repeatKey?: string; repeatWindowMs?: number };

/**
 * The last look before a delayed notification goes out: an assignment that was undone, a
 * mention that was deleted, or a share that was taken back sends nothing. Returns the job to
 * deliver (with the current row or block filled in), or null to drop it. A `repeatKey` asks
 * the caller to drop it as well if the same key was delivered within `repeatWindowMs`.
 */
export async function prepareDeferredNotify(job: NotifyJob): Promise<ReadyNotify | null> {
  const payload = job.payload ?? {};
  if (job.kind === "assigned" && Array.isArray(payload.propertyIds)) return readyAssignment(job);
  if (job.kind === "mention" && payload.source === "page" && typeof payload.blockId === "string")
    return readyPageMention(job, payload.blockId);
  if (job.kind === "page_shared" && job.pageId) {
    const still = await first(
      "SELECT 1 AS ok FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND subject_id = ?",
      [job.pageId, job.userId],
    );
    if (!still) return null;
    // Never announce a page the person can't open (for instance after they were deactivated).
    if (!(await usersWhoCanView(job.pageId, [job.userId])).has(job.userId)) return null;
    if (!job.actorId) return { job };
    // Share, Undo, share again inside the delay queues two jobs: only one reaches the person.
    return {
      job,
      repeatKey: shareRepeatKey(job.pageId, job.actorId, job.userId),
      repeatWindowMs: SHARE_REPEAT_WINDOW_MS,
    };
  }
  if (job.kind === "access_request" && job.pageId && typeof payload.requestId === "string") {
    // Answered (or the page trashed) before it went out: nothing to ask any more.
    const open = await first(
      `SELECT 1 AS ok FROM access_requests a JOIN pages p ON p.id = a.page_id
       WHERE a.id = ? AND a.page_id = ? AND a.status = 'pending' AND p.archived = 0`,
      [payload.requestId, job.pageId],
    );
    if (!open || !job.actorId) return null;
    // Asking again after an answer is news (the old item was dealt with); asking again while
    // waiting reaches each approver at most once a day.
    if (payload.reopened) return { job };
    return {
      job,
      repeatKey: accessRequestRepeatKey(job.pageId, job.actorId, job.userId),
      repeatWindowMs: ACCESS_REQUEST_REPEAT_WINDOW_MS,
    };
  }
  if (job.kind === "access_granted" && job.pageId && typeof payload.requestId === "string") {
    // Approve, Undo inside the delay: the requester never hears about it.
    const still = await first(
      `SELECT 1 AS ok FROM access_requests a JOIN page_shares s
         ON s.page_id = a.page_id AND s.subject_type = 'user' AND s.subject_id = a.user_id
       WHERE a.id = ? AND a.status = 'granted' AND a.user_id = ?`,
      [payload.requestId, job.userId],
    );
    return still ? { job } : null;
  }
  return { job };
}

async function readyAssignment(job: NotifyJob): Promise<ReadyNotify | null> {
  const propertyIds = (job.payload.propertyIds as unknown[]).filter(
    (id): id is string => typeof id === "string",
  );
  const listed = (
    Array.isArray(job.payload.rowIds) ? job.payload.rowIds : [job.pageId]
  ) as unknown[];
  const rowIds = listed.filter((id): id is string => typeof id === "string").slice(0, 200);
  if (!propertyIds.length || !rowIds.length || !job.actorId) return null;

  const held = new Map<string, { title: string; databaseId: string | null }>();
  for (const slice of chunked(rowIds, 80))
    for (const r of await all<{
      page_id: string;
      value_json: string | null;
      title: string;
      database_id: string | null;
    }>(
      `SELECT v.page_id, v.value_json, p.title, p.database_id FROM property_values v
       JOIN pages p ON p.id = v.page_id
       WHERE p.archived = 0 AND v.property_id IN (${placeholders(propertyIds)})
         AND v.page_id IN (${placeholders(slice)})`,
      [...propertyIds, ...slice],
    ))
      if (holdsPerson(r.value_json, job.userId))
        held.set(r.page_id, { title: r.title, databaseId: r.database_id });
  if (!held.size) return null;

  const viewer = await sessionUserById(job.userId);
  if (!viewer) return null;
  const visible = await filterVisiblePageIds(viewer, [...held.keys()]);
  const still = rowIds.filter((id) => held.has(id) && visible.has(id));
  if (!still.length) return null;

  if (still.length === 1) {
    const rowId = still[0]!;
    return {
      job: { ...job, pageId: rowId, payload: { ...job.payload, rowIds: still } },
      repeatKey: assignRepeatKey(rowId, job.actorId, job.userId),
      repeatWindowMs: ASSIGN_REPEAT_WINDOW_MS,
    };
  }
  // Several rows at once: one notification that opens their database, naming the rows.
  const databaseId = held.get(still[0]!)!.databaseId;
  const showDatabase =
    !!databaseId && (await filterVisiblePageIds(viewer, [databaseId])).has(databaseId);
  return {
    job: {
      ...job,
      pageId: showDatabase ? databaseId : still[0]!,
      payload: {
        ...job.payload,
        rowIds: still,
        snippet: rowTitlesSnippet(still.map((id) => held.get(id)!.title)),
      },
    },
  };
}

async function readyPageMention(job: NotifyJob, blockId: string): Promise<ReadyNotify | null> {
  if (!job.pageId || !job.actorId) return null;
  const page = await first<{ archived: number; snapshot_json: string | null }>(
    `SELECT p.archived, d.snapshot_json FROM pages p
     LEFT JOIN page_documents d ON d.page_id = p.id WHERE p.id = ?`,
    [job.pageId],
  );
  if (!page || page.archived || !page.snapshot_json) return null;
  let blocks: unknown;
  try {
    blocks = JSON.parse(page.snapshot_json);
  } catch {
    return null;
  }
  const hit = findMention(blocks, job.userId, blockId);
  if (!hit) return null;
  if (!(await usersWhoCanView(job.pageId, [job.userId])).has(job.userId)) return null;
  return {
    job: {
      ...job,
      payload: { ...job.payload, blockId: hit.blockId, snippet: hit.text.slice(0, 140) },
    },
    repeatKey: mentionRepeatKey(job.pageId, job.actorId, job.userId),
    repeatWindowMs: MENTION_REPEAT_WINDOW_MS,
  };
}
