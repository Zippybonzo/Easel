import type { RecordDTO } from "@/bases/types";
import { RESYNC_THRESHOLD, publishBaseDelta } from "./publish";
import type { OpenBase } from "./registry";

export type WriteEvent = {
  tableId: string;
  kind: "created" | "updated" | "deleted";
  ids: number[];
  fieldIds?: string[];
  /** Records as they were before an update, when an automation needs transitions. */
  before?: Map<number, RecordDTO>;
  /** How many automation hops led to this write; 0 for people. */
  depth?: number;
  /** Imports and syncs do not fire record triggers. */
  quiet?: boolean;
  /** The caller publishes the change itself (an AI job, in one tagged update). */
  silent?: boolean;
};

type Listener = (open: OpenBase, event: WriteEvent) => Promise<void>;

let listener: Listener | null = null;

/** The automation engine registers itself here, keeping record writes free of its imports. */
export function onBaseWrite(fn: Listener): void {
  listener = fn;
}

export async function needsBefore(open: OpenBase, tableId: string): Promise<boolean> {
  const { interest } = await import("./automations/interest");
  return (await interest(open)).transitionTables.has(tableId);
}

export async function emitWrite(open: OpenBase, event: WriteEvent): Promise<void> {
  if (!event.ids.length) return;
  // Stored formula results are brought up to date before anyone is told about the write, so
  // a filter or sort that reads them sees this change.
  const { refreshFormulasAfterWrite } = await import("./formula-store");
  await refreshFormulasAfterWrite(open, event.tableId, event.ids);
  if (!event.silent) await publishWrite(open, event);
  if (event.quiet) return;
  if (!listener) await import("./automations/trigger");
  try {
    await listener?.(open, event);
  } catch (error) {
    console.error("base automation trigger failed", error);
  }
}

/** Pushes committed record changes to the base's room (no-op until realtime is wired). */
async function publishWrite(open: OpenBase, event: WriteEvent): Promise<void> {
  const { isRoomOccupied } = await import("@/server/collab/publish");
  // Building row deltas costs a read; skip it when nobody has the base open.
  if (!(await isRoomOccupied(`base:${open.base.id}`).catch(() => false))) return;
  if (event.kind === "deleted") {
    publishBaseDelta(open.base.id, open.userId, {
      scope: event.tableId,
      kind: "delete",
      ids: event.ids.map(String),
    });
    return;
  }
  if (event.quiet || event.ids.length > RESYNC_THRESHOLD) {
    publishBaseDelta(open.base.id, open.userId, { scope: event.tableId, kind: "resync" });
    return;
  }
  // A restricted record's values go only to the people added to it: the room is everyone with
  // the base open, so it gets a resync instead and each person refetches what they may see.
  const { hiddenFromSomeone } = await import("./restrictions");
  const guarded = hiddenFromSomeone(open.records, event.tableId);
  if (event.ids.some((id) => guarded.has(id))) {
    publishBaseDelta(open.base.id, open.userId, { scope: event.tableId, kind: "resync" });
    return;
  }
  const { getRecords } = await import("./records");
  const records = await getRecords(open, event.tableId, event.ids);
  publishBaseDelta(open.base.id, open.userId, {
    scope: event.tableId,
    kind: "upsert",
    records: records.map((r) => ({
      id: String(r.id),
      values: r.cells,
      updatedAt: r.updatedAt,
      updatedBy: r.updatedBy,
      createdAt: r.createdAt,
      createdBy: r.createdBy,
    })),
  });
}
