import type { InterfaceDTO, InterfaceElement, InterfaceLayout } from "@/bases/interfaces";
import { GRID_COLUMNS } from "@/bases/interfaces";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { OpenBase } from "./registry";

type Row = {
  id: string;
  name: string;
  position: number;
  layout: string;
  created_at: string;
  updated_at: string;
};

const toDTO = (r: Row): InterfaceDTO => ({
  id: r.id,
  name: r.name,
  position: Number(r.position),
  layout: JSON.parse(r.layout || '{"elements":[]}'),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function listInterfaces(open: OpenBase): Promise<InterfaceDTO[]> {
  return (
    await open.store.all<Row>(
      `SELECT * FROM ${open.store.table("_interfaces")} ORDER BY position, created_at`,
    )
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
    config: e.config ?? {},
  }));
  for (const e of elements) if (e.x + e.w > GRID_COLUMNS) e.x = GRID_COLUMNS - e.w;
  const size = JSON.stringify({ elements }).length;
  if (size > 200_000) throw badRequest("This page has too much in it");
  return { elements };
}

export async function createInterface(
  open: OpenBase,
  name: string,
  layout: InterfaceLayout,
): Promise<InterfaceDTO> {
  const id = newId();
  const now = nowIso();
  const position = Number(
    (
      await open.store.first<{ p: number }>(
        `SELECT MAX(position) AS p FROM ${open.store.table("_interfaces")}`,
      )
    )?.p ?? 0,
  );
  await open.store.run(
    `INSERT INTO ${open.store.table("_interfaces")} (id, name, position, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, name.trim() || "Untitled page", position + 1, JSON.stringify(clean(layout)), now, now],
  );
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
  return getInterface(open, id);
}

export async function deleteInterface(open: OpenBase, id: string): Promise<void> {
  await getInterface(open, id);
  await open.store.run(`DELETE FROM ${open.store.table("_interfaces")} WHERE id = ?`, [id]);
}
