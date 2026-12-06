import { badRequest, forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import {
  announce,
  pageInfo,
  payloadFor,
  requireRowSuggest,
  rightsOn,
} from "@/server/suggestions/service";
import { openSuggestions, upsertSuggestion } from "@/server/suggestions/store";
import { z } from "zod";

/** Open suggestions on a page, database or base, with what the viewer may do with them. */
export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const page = await pageInfo(pageId);
  if (page.kind === "base") {
    const { requireBase } = await import("@/server/bases/registry");
    const open = await requireBase(pageId, "read");
    return json(
      await payloadFor(
        user,
        pageId,
        await openSuggestions(pageId),
        (tableId) => open.records.hidden.get(tableId) ?? [],
      ),
    );
  }
  return json(await payloadFor(user, pageId, await openSuggestions(pageId)));
});

const zKey = z.string().min(1).max(120);

/**
 * Suggests a change to a database row or base record: a value (`update`, one cell), a new row
 * or record (`create`, keyed by the suggester so they can keep filling it in), or removing one
 * (`delete`). Suggesting again on the same thing replaces the earlier suggestion.
 */
export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const page = await pageInfo(pageId);
  const input = await parseBody(
    request,
    z.object({
      op: z.enum(["update", "create", "delete"]),
      targetId: z.string().max(64).nullable().default(null),
      tableId: z.string().max(64).nullable().default(null),
      fieldId: z.string().max(64).nullable().default(null),
      key: zKey.optional(),
      before: z.any().optional(),
      after: z.any().optional(),
    }),
  );
  const targetId = input.targetId ?? null;
  const fieldId = input.fieldId ?? null;
  const tableId = input.tableId ?? null;
  if (input.op !== "create" && !targetId) throw badRequest("Say which row or record");
  if (input.op === "update" && !fieldId) throw badRequest("Say which field");
  let target: "row" | "record";
  if (page.kind === "base") {
    target = "record";
    if (!tableId) throw badRequest("Say which table");
    const { requireBase } = await import("@/server/bases/registry");
    const { requireTable } = await import("@/server/bases/structure");
    const open = await requireBase(pageId, "read");
    requireTable(open, tableId);
    const rights = await rightsOn(user, pageId);
    if (!rights.suggest) throw forbidden("You can’t suggest changes here");
    if (targetId && (open.records.hidden.get(tableId) ?? []).includes(Number(targetId)))
      throw forbidden("You can’t suggest changes here");
  } else if (page.kind === "database") {
    target = "row";
    await requireRowSuggest(user, pageId, input.op === "create" ? null : targetId);
  } else throw badRequest("Pages take block suggestions");

  const itemKey =
    input.op === "update"
      ? `${target}:${tableId ?? ""}:${targetId}:${fieldId}`
      : input.op === "delete"
        ? `${target}-delete:${tableId ?? ""}:${targetId}`
        : `${target}-create:${tableId ?? ""}:${input.key ?? crypto.randomUUID()}`;
  const id = await upsertSuggestion({
    workspaceId: page.workspace_id,
    pageId,
    target,
    op: input.op,
    itemKey,
    targetId,
    tableId,
    fieldId,
    before: input.before ?? null,
    after: input.after ?? null,
    authorId: user.id,
  });
  await announce(pageId);
  return json({ id });
});
