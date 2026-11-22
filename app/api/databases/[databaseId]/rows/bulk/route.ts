import { badRequest } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import {
  BULK_CELL_LIMIT,
  type BulkCell,
  bulkWeight,
  bulkWriteRows,
} from "@/server/db/queries/row-bulk";
import { requireLinkedValues } from "@/server/db/queries/row-writes";
import { loadRows, requireRowsEditable, requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const linkedIds = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      cells: z
        .array(
          z.object({
            pageId: z.string().min(1),
            propertyId: z.string().min(1),
            value: z.any(),
          }),
        )
        .max(BULK_CELL_LIMIT)
        .default([]),
      creates: z.array(z.record(z.any())).max(BULK_CELL_LIMIT).default([]),
    }),
  );
  const cells: BulkCell[] = (body.cells ?? []).map((c) => ({ ...c, value: c.value ?? null }));
  const creates = body.creates ?? [];
  if (bulkWeight(cells, creates) > BULK_CELL_LIMIT)
    throw badRequest(`A bulk edit can change at most ${BULK_CELL_LIMIT} cells`);
  if (!cells.length && !creates.length) return json({ rows: [], created: [] });

  const pageIds = [...new Set(cells.map((c) => c.pageId))];
  await requireRowsOf(databaseId, pageIds);
  await requireRowsEditable(user, pageIds);

  const byProperty = new Map<string, { ids: Set<string>; pages: Set<string> }>();
  for (const cell of cells) {
    const entry = byProperty.get(cell.propertyId) ?? { ids: new Set(), pages: new Set() };
    for (const id of linkedIds(cell.value)) entry.ids.add(id);
    entry.pages.add(cell.pageId);
    byProperty.set(cell.propertyId, entry);
  }
  for (const [propertyId, entry] of byProperty)
    if (entry.ids.size)
      await requireLinkedValues(user, databaseId, { [propertyId]: [...entry.ids] }, [
        ...entry.pages,
      ]);

  const createdLinks = new Map<string, Set<string>>();
  for (const values of creates)
    for (const [propertyId, value] of Object.entries(values)) {
      const ids = linkedIds(value);
      if (!ids.length) continue;
      const set = createdLinks.get(propertyId) ?? new Set();
      for (const id of ids) set.add(id);
      createdLinks.set(propertyId, set);
    }
  if (createdLinks.size)
    await requireLinkedValues(
      user,
      databaseId,
      Object.fromEntries([...createdLinks].map(([k, v]) => [k, [...v]])),
    );

  const result = await bulkWriteRows({
    databaseId,
    cells,
    creates,
    actorId: user.id,
  });
  const rows = await loadRows([...result.updated, ...result.created], databaseId);
  return json({ rows, created: result.created });
});
