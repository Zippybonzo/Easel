import { waitUntil } from "@/server/cf";
import { publishRoomDelta, writerClientId } from "@/server/collab/publish";

export type BaseDelta = {
  actor: { userId: string; clientId?: number } | null;
  scope: string;
  kind: "upsert" | "delete" | "reorder" | "schema" | "views" | "resync";
  records?: { id: string; values?: Record<string, unknown>; [k: string]: unknown }[];
  ids?: string[];
  meta?: unknown;
};

/** Writes larger than this publish one "resync" for the table instead of rows. */
export const RESYNC_THRESHOLD = 200;

async function roomClientId(roomId: string): Promise<number | undefined> {
  try {
    const { headers } = await import("next/headers");
    return writerClientId(await headers(), roomId);
  } catch {
    return undefined;
  }
}

const pending = new Map<string, { deltas: BaseDelta[] }>();

/**
 * Sends a committed change to everyone in the base's room. Deltas raised while one request
 * (or one automation step) runs are collected and sent in a single call after the current
 * turn; `publishRoomDelta` itself returns early when nobody has the base open. Never throws.
 */
export function publishBaseDelta(
  baseId: string,
  userId: string | null,
  delta: Omit<BaseDelta, "actor">,
): void {
  const key = `${baseId}:${userId ?? ""}`;
  const entry = { ...delta, actor: userId ? { userId } : null } as BaseDelta;
  const existing = pending.get(key);
  if (existing) {
    existing.deltas.push(entry);
    return;
  }
  pending.set(key, { deltas: [entry] });
  const roomId = `base:${baseId}`;
  waitUntil(
    (async () => {
      await new Promise((r) => setTimeout(r, 0));
      const batch = pending.get(key);
      pending.delete(key);
      if (!batch) return;
      const clientId = await roomClientId(roomId);
      const deltas = collapse(batch.deltas).map((d) => ({
        ...d,
        actor:
          d.actor || clientId !== undefined ? { userId: d.actor?.userId ?? "", clientId } : null,
      }));
      await publishRoomDelta(roomId, deltas);
    })().catch(() => {}),
  );
}

/** A table that is resyncing needs no row deltas alongside it. */
function collapse(deltas: BaseDelta[]): BaseDelta[] {
  const resync = new Set(deltas.filter((d) => d.kind === "resync").map((d) => d.scope));
  const seen = new Set<string>();
  return deltas.filter((d) => {
    if (resync.has(d.scope) && (d.kind === "upsert" || d.kind === "delete")) return false;
    if (d.kind === "resync" || d.kind === "schema" || d.kind === "views") {
      const k = `${d.kind}:${d.scope}`;
      if (seen.has(k)) return false;
      seen.add(k);
    }
    return true;
  });
}
