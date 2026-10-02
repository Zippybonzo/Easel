import { notFound } from "@/lib/errors";
import type { SessionUser } from "../../auth/session";
import { requirePermission } from "../../permissions/resolve";
import { first } from "../client";
import { isSourceOf, requireSourceOf } from "./data-sources";
import { inSameWorkspace } from "./lookup";

type ViewOwnership = {
  id: string;
  database_id: string;
  container_id: string | null;
  owner_block_id: string | null;
  owner_page_id: string | null;
};

export type ViewOwner = { ownerBlockId?: string | null; ownerPageId?: string | null };

const blockOwned = (owner: ViewOwner) => !!owner.ownerBlockId && !!owner.ownerPageId;

async function ownershipOf(viewId: string): Promise<ViewOwnership> {
  const row = await first<ViewOwnership>(
    "SELECT id, database_id, container_id, owner_block_id, owner_page_id FROM views WHERE id = ?",
    [viewId],
  );
  if (!row) throw notFound("View not found");
  return row;
}

/**
 * A view that belongs to a block on a page is part of that page, the way a linked view is:
 * editing the page and reading the database is enough to change it. Every other view needs
 * edit access to the database that hosts it.
 */
export async function requireViewEditor(user: SessionUser, viewId: string) {
  const row = await ownershipOf(viewId);
  const host = row.container_id ?? row.database_id;
  if (row.owner_block_id && row.owner_page_id) {
    await requirePermission(user, row.owner_page_id, "edit");
    await requirePermission(user, host, "view");
  } else await requirePermission(user, host, "edit");
  return { host, ownerBlockId: row.owner_block_id, ownerPageId: row.owner_page_id };
}

export async function requireViewCreator(user: SessionUser, hostId: string, owner: ViewOwner) {
  if (!blockOwned(owner)) {
    await requirePermission(user, hostId, "edit");
    if (owner.ownerPageId) await requirePermission(user, owner.ownerPageId, "edit");
    return;
  }
  await requirePermission(user, owner.ownerPageId!, "edit");
  await requirePermission(user, hostId, "view");
  const elsewhere = await first<{ owner_page_id: string | null }>(
    "SELECT owner_page_id FROM views WHERE owner_block_id = ? AND (owner_page_id IS NULL OR owner_page_id <> ?) LIMIT 1",
    [owner.ownerBlockId, owner.ownerPageId],
  );
  if (elsewhere) await requirePermission(user, elsewhere.owner_page_id ?? hostId, "edit");
}

export async function requireViewSource(
  user: SessionUser,
  hostId: string,
  sourceId: string,
  owner: ViewOwner,
) {
  if (sourceId === hostId) return;
  if (!owner.ownerBlockId || (await isSourceOf(hostId, sourceId)))
    await requireSourceOf(hostId, sourceId);
  else {
    const page = await first<{ kind: string; archived: number }>(
      "SELECT kind, archived FROM pages WHERE id = ?",
      [sourceId],
    );
    if (
      !page ||
      page.kind !== "database" ||
      page.archived ||
      !(await inSameWorkspace(hostId, sourceId))
    )
      throw notFound("Database not found");
  }
  await requirePermission(user, sourceId, "view");
}
