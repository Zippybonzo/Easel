import type { InterfaceDTO, InterfaceElement, InterfaceLayout } from "@/bases/interfaces";
import { GRID_COLUMNS } from "@/bases/interfaces";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { isUlid } from "./ident";
import type { OpenBase } from "./registry";

export const MAX_PAGES_PER_APP = 30;

type Row = {
  id: string;
  app_id: string | null;
  name: string;
  position: number;
  layout: string;
  created_at: string;
  updated_at: string;
};

const toDTO = (r: Row): InterfaceDTO => ({
  id: r.id,
  appId: r.app_id ?? null,
  name: r.name,
  position: Number(r.position),
  layout: JSON.parse(r.layout || '{"elements":[]}'),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function listInterfaces(open: OpenBase, appId?: string): Promise<InterfaceDTO[]> {
  const t = open.store.table("_interfaces");
  return (
    appId
      ? await open.store.all<Row>(
          `SELECT * FROM ${t} WHERE app_id = ? ORDER BY position, created_at`,
          [appId],
        )
      : await open.store.all<Row>(`SELECT * FROM ${t} ORDER BY position, created_at`)
  ).map(toDTO);
}

export async function getInterface(open: OpenBase, id: string): Promise<InterfaceDTO> {
  const row = await open.store.first<Row>(
    `SELECT * FROM ${open.store.table("_interfaces")} WHERE id = ?`,
    [id],
  );
  if (!row) throw notFound("Interface not found");
  return toDTO(row);
}

function clean(layout: InterfaceLayout): InterfaceLayout {
  const elements: InterfaceElement[] = (layout.elements ?? []).slice(0, 60).map((e) => ({
    id: /^[A-Za-z0-9_-]{1,40}$/.test(e.id) ? e.id : newId(),
    type: e.type,
    x: Math.max(0, Math.min(GRID_COLUMNS - 1, Math.round(e.x))),
    y: Math.max(0, Math.min(500, Math.round(e.y))),
    w: Math.max(1, Math.min(GRID_COLUMNS, Math.round(e.w))),
    h: Math.max(1, Math.min(40, Math.round(e.h))),
    // `frozen` belongs to published snapshots only.
    config: { ...(e.config ?? {}), frozen: undefined },
  }));
  for (const e of elements) if (e.x + e.w > GRID_COLUMNS) e.x = GRID_COLUMNS - e.w;
  const out: InterfaceLayout = { elements };
  if (layout.recordTableId && isUlid(layout.recordTableId))
    out.recordTableId = layout.recordTableId;
  if (layout.hidden) out.hidden = true;
  const size = JSON.stringify(out).length;
  if (size > 200_000) throw badRequest("This page has too much in it");
  return out;
}

/** Gives new ids to elements whose id is already used, keeping details pointed at their list. */
function freshIds(layout: InterfaceLayout, taken: Set<string>): InterfaceLayout {
  const renamed = new Map<string, string>();
  const seen = new Set(taken);
  const elements = layout.elements.map((e) => {
    if (!seen.has(e.id)) {
      seen.add(e.id);
      return e;
    }
    const id = newId();
    renamed.set(e.id, id);
    seen.add(id);
    return { ...e, id };
  });
  if (!renamed.size) return layout;
  return {
    ...layout,
    elements: elements.map((e) =>
      e.config?.sourceElementId && renamed.has(e.config.sourceElementId)
        ? { ...e, config: { ...e.config, sourceElementId: renamed.get(e.config.sourceElementId) } }
        : e,
    ),
  };
}

/** Pages belong to an app; one made without saying which goes into the base's first app. */
export async function createInterface(
  open: OpenBase,
  name: string,
  layout: InterfaceLayout,
  options: { appId?: string | null; id?: string } = {},
): Promise<InterfaceDTO> {
  const { defaultAppId, requireApp, touchApp } = await import("./apps");
  const appId = options.appId
    ? (await requireApp(open, options.appId)).id
    : await defaultAppId(open);
  const id = options.id && isUlid(options.id) ? options.id : newId();
  const now = nowIso();
  const count = await open.store.first<{ n: number; p: number | null }>(
    `SELECT COUNT(*) AS n, MAX(position) AS p FROM ${open.store.table("_interfaces")} WHERE app_id = ?`,
    [appId],
  );
  if (Number(count?.n ?? 0) >= MAX_PAGES_PER_APP)
    throw badRequest(`An app can have at most ${MAX_PAGES_PER_APP} pages`);
  // Requests name elements by id across the whole app, so a copied page gets ids of its own.
  const taken = new Set<string>();
  for (const page of await listInterfaces(open, appId))
    for (const e of page.layout.elements ?? []) taken.add(e.id);
  await open.store.run(
    `INSERT INTO ${open.store.table("_interfaces")} (id, app_id, name, position, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      appId,
      name.trim() || "Untitled page",
      Number(count?.p ?? 0) + 1,
      JSON.stringify(freshIds(clean(layout), taken)),
      now,
      now,
    ],
  );
  await touchApp(open, appId);
  return getInterface(open, id);
}

export async function updateInterface(
  open: OpenBase,
  id: string,
  patch: { name?: string; layout?: InterfaceLayout; position?: number },
): Promise<InterfaceDTO> {
  const current = await getInterface(open, id);
  await open.store.run(
    `UPDATE ${open.store.table("_interfaces")} SET name = ?, layout = ?, position = ?, updated_at = ? WHERE id = ?`,
    [
      patch.name?.trim() || current.name,
      JSON.stringify(patch.layout ? clean(patch.layout) : current.layout),
      patch.position ?? current.position,
      nowIso(),
      id,
    ],
  );
  if (current.appId) await (await import("./apps")).touchApp(open, current.appId);
  return getInterface(open, id);
}

export async function deleteInterface(open: OpenBase, id: string): Promise<void> {
  const page = await getInterface(open, id);
  await open.store.run(`DELETE FROM ${open.store.table("_interfaces")} WHERE id = ?`, [id]);
  if (page.appId) await (await import("./apps")).touchApp(open, page.appId);
}
