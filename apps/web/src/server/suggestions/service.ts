import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import type { SuggestionDTO, SuggestionRights, SuggestionsPayload } from "@/suggestions/types";
import type { SessionUser } from "../auth/session";
import { first } from "../db/client";
import { propertyMap } from "../db/queries/database";
import {
  createRow,
  deleteRows,
  requireLinkedValues,
  updateRowValues,
} from "../db/queries/row-writes";
import { requireRowsEditable } from "../db/queries/rows";
import { broadcastToPage } from "../durable-objects/client";
import { resolvePagePermission, resolvePagePermissions } from "../permissions/resolve";
import { commenterSuggestionsAllowed, suggestionRights } from "./policy";
import { markResolved, recentlyResolved, suggestionById } from "./store";

type PageInfo = {
  id: string;
  kind: string;
  workspace_id: string;
  archived: number;
  locked: number;
};

export async function pageInfo(pageId: string): Promise<PageInfo> {
  const page = await first<PageInfo>(
    "SELECT id, kind, workspace_id, archived, locked FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id)
    throw notFound("This page does not exist, or you do not have access to it");
  return page;
}

/** What this person may do with suggestions on a page (or a database, or a base). */
export async function rightsOn(
  user: SessionUser,
  pageId: string,
): Promise<SuggestionRights & { level: string; commentersMay: boolean }> {
  const [level, commentersMay] = await Promise.all([
    resolvePagePermission(user, pageId),
    commenterSuggestionsAllowed(pageId),
  ]);
  if (level === "none") throw notFound("This page does not exist, or you do not have access to it");
  return { ...suggestionRights(level, commentersMay), level, commentersMay };
}

/**
 * Open suggestions this person may see: a database's suggestions on rows they can't open are
 * left out (a restricted row), and so are a base's on records hidden from them.
 */
export async function visibleSuggestions(
  user: SessionUser,
  pageId: string,
  list: SuggestionDTO[],
  hiddenRecords?: (tableId: string) => number[],
): Promise<SuggestionDTO[]> {
  const rowIds = [
    ...new Set(list.filter((s) => s.target === "row" && s.targetId).map((s) => s.targetId!)),
  ];
  const rowLevels = rowIds.length ? await resolvePagePermissions(user, rowIds) : new Map();
  return list.filter((s) => {
    if (s.target === "row" && s.targetId) return (rowLevels.get(s.targetId) ?? "none") !== "none";
    if (s.target === "record" && s.targetId && s.tableId && hiddenRecords)
      return !hiddenRecords(s.tableId).includes(Number(s.targetId));
    return true;
  });
}

export async function payloadFor(
  user: SessionUser,
  pageId: string,
  list: SuggestionDTO[],
  hiddenRecords?: (tableId: string) => number[],
): Promise<SuggestionsPayload> {
  const [rights, resolvedLately] = await Promise.all([
    rightsOn(user, pageId),
    recentlyResolved(pageId, user.id),
  ]);
  return {
    suggestions: await visibleSuggestions(user, pageId, list, hiddenRecords),
    rights: { suggest: rights.suggest, resolve: rights.resolve },
    commenterSuggestions: rights.commentersMay,
    recentlyResolved: resolvedLately,
  };
}

/** The level that decides suggesting on a row: the row's own, since a row can be protected. */
export async function requireRowSuggest(
  user: SessionUser,
  databaseId: string,
  rowId: string | null,
) {
  const [level, commentersMay] = await Promise.all([
    resolvePagePermission(user, rowId ?? databaseId),
    commenterSuggestionsAllowed(databaseId),
  ]);
  if (level === "none") throw notFound("This row does not exist, or you do not have access to it");
  if (!suggestionRights(level, commentersMay).suggest)
    throw forbidden("You can’t suggest changes here");
  if (rowId) {
    const row = await first<{ database_id: string | null; archived: number }>(
      "SELECT database_id, archived FROM pages WHERE id = ?",
      [rowId],
    );
    if (row?.database_id !== databaseId) throw badRequest("That row is not in this database");
    if (row.archived) throw conflict("That row is in the trash");
  }
}

/** Tells everyone with the page open that its suggestions changed. Never throws. */
export async function announce(pageId: string): Promise<void> {
  await broadcastToPage(pageId, "suggestions_changed").catch(() => {});
}

/**
 * Accepts or rejects a suggestion. Row and record changes are written here, as the person
 * accepting; a block suggestion was already applied by their editor (the page lives in its
 * Durable Object), so accepting one only records that. Rejecting your own is withdrawing it.
 */
export async function resolve(
  user: SessionUser,
  id: string,
  action: "accept" | "reject",
): Promise<{ status: string; suggestion: SuggestionDTO }> {
  const s = await suggestionById(id);
  if (!s) throw notFound("Suggestion not found");
  const own = s.author.id === user.id;
  const level = await resolvePagePermission(
    user,
    s.target === "row" && s.targetId && s.op !== "create" ? s.targetId : s.pageId,
  );
  if (level === "none") throw notFound("Suggestion not found");
  if (s.status !== "open") throw conflict("Someone already dealt with this suggestion");
  const canResolve = level === "edit" || level === "full";
  if (action === "reject") {
    if (!canResolve && !own) throw forbidden("Only people who can edit can reject suggestions");
    const status = own ? "withdrawn" : "rejected";
    if (!(await markResolved(id, status, user.id)))
      throw conflict("Someone already dealt with this suggestion");
    return { status, suggestion: s };
  }
  if (!canResolve) throw forbidden("Only people who can edit can accept suggestions");
  if (s.target === "block" && (await pageInfo(s.pageId)).locked)
    throw conflict("This page is locked");
  if (s.target === "row") await applyRow(user, s);
  else if (s.target === "record") await applyRecord(s);
  if (!(await markResolved(id, "accepted", user.id)))
    throw conflict("Someone already dealt with this suggestion");
  return { status: "accepted", suggestion: s };
}

async function applyRow(user: SessionUser, s: SuggestionDTO): Promise<void> {
  const databaseId = s.pageId;
  if (s.op === "create") {
    const values = (s.after ?? {}) as Record<string, unknown>;
    await requireLinkedValues(user, databaseId, values);
    await createRow({ databaseId, actorId: user.id, values, notifyAssignees: true });
    return;
  }
  if (!s.targetId) throw badRequest("This suggestion has no row");
  await requireRowsEditable(user, [s.targetId]);
  if (s.op === "delete") {
    await deleteRows([s.targetId], user.id);
    return;
  }
  if (!s.fieldId) throw badRequest("This suggestion has no property");
  const props = await propertyMap(databaseId);
  const values = { [s.fieldId]: s.after };
  await requireLinkedValues(user, databaseId, values, [s.targetId], props);
  await updateRowValues(s.targetId, values, user.id, { props });
}

async function applyRecord(s: SuggestionDTO): Promise<void> {
  const { requireBase } = await import("../bases/registry");
  const { requireTable } = await import("../bases/structure");
  const { bulkDelete, createAndEmit, updateAndEmit } = await import("../bases/mutations");
  const open = await requireBase(s.pageId, "edit");
  if (!s.tableId) throw badRequest("This suggestion has no table");
  requireTable(open, s.tableId);
  if (s.op === "create") {
    await createAndEmit(open, s.tableId, [(s.after ?? {}) as Record<string, unknown>]);
    return;
  }
  const recordId = Number(s.targetId);
  if (!Number.isInteger(recordId) || recordId <= 0)
    throw badRequest("This suggestion has no record");
  if (s.op === "delete") {
    await bulkDelete(open, s.tableId, { ids: [recordId] });
    return;
  }
  if (!s.fieldId) throw badRequest("This suggestion has no field");
  await updateAndEmit(open, s.tableId, [{ id: recordId, cells: { [s.fieldId]: s.after } }]);
}
