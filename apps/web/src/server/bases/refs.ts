import { badRequest } from "@/lib/errors";
import { all } from "@/server/db/client";
import { chunked } from "@/server/db/in-list";
import { activeMemberIds } from "@/server/tenancy/workspaces";
import type { OpenBase } from "./registry";

/**
 * Person and attachment cells point at rows in the main database; make sure they belong to
 * this base's workspace before they are stored.
 */
export async function validateRefs(
  open: OpenBase,
  tableId: string,
  cellsList: Record<string, unknown>[],
): Promise<void> {
  const users = new Set<string>();
  const files = new Set<string>();
  const fields = new Map(
    open.schema.fields.filter((f) => f.tableId === tableId).map((f) => [f.id, f]),
  );
  for (const cells of cellsList)
    for (const [fieldId, value] of Object.entries(cells ?? {})) {
      const field = fields.get(fieldId);
      if (!field || value === null || value === undefined) continue;
      if (field.type === "user")
        for (const id of Array.isArray(value) ? value : [value]) users.add(String(id));
      if (field.type === "attachment" && Array.isArray(value))
        for (const a of value) if (a && typeof a.id === "string") files.add(a.id);
    }
  if (users.size) {
    const active = await activeMemberIds(open.base.workspaceId, [...users]);
    for (const id of users)
      if (!active.has(id)) throw badRequest("That person is not in this workspace");
  }
  if (files.size) {
    const found = new Set<string>();
    for (const chunk of chunked([...files], 90)) {
      const rows = await all<{ id: string }>(
        `SELECT id FROM files WHERE workspace_id = ? AND id IN (${chunk.map(() => "?").join(", ")})`,
        [open.base.workspaceId, ...chunk],
      );
      for (const r of rows) found.add(r.id);
    }
    for (const id of files)
      if (!found.has(id)) throw badRequest("That file is not in this workspace");
  }
}
