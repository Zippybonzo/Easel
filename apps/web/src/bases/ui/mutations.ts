"use client";

import type { RecordDTO } from "../types";
import { basePatch as apiPatch, basePost as apiPost } from "./api";
import type { RecordWindow } from "./records";
import type { SuggestRecordWrites } from "./suggestions";

export type CellChange = { id: number; cells: Record<string, unknown> };

type UndoEntry =
  | { kind: "cells"; tableId: string; before: CellChange[]; after: CellChange[] }
  | { kind: "delete"; tableId: string; records: RecordDTO[] }
  | { kind: "create"; tableId: string; ids: number[] };

const LIMIT = 100;

/** Per-base undo history for record edits made in this tab. */
export class UndoStack {
  private past: UndoEntry[] = [];
  private future: UndoEntry[] = [];
  push(entry: UndoEntry) {
    this.past.push(entry);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
  }
  takeUndo(tableId: string): UndoEntry | null {
    const i = this.past.map((e) => e.tableId).lastIndexOf(tableId);
    if (i < 0) return null;
    const [entry] = this.past.splice(i, 1);
    this.future.push(entry!);
    return entry!;
  }
  takeRedo(tableId: string): UndoEntry | null {
    const i = this.future.map((e) => e.tableId).lastIndexOf(tableId);
    if (i < 0) return null;
    const [entry] = this.future.splice(i, 1);
    this.past.push(entry!);
    return entry!;
  }
}

export type Notify = (message: string, tone?: "error" | "default") => void;
export type Broadcast = (change: {
  tableId: string;
  kind: "records" | "schema" | "views";
  recordIds?: string[];
}) => void;

export function recordActions(input: {
  baseId: string;
  tableId: string;
  win: RecordWindow;
  undo: UndoStack;
  notify: Notify;
  broadcast: Broadcast;
  /** Suggesting mode: while active, writes become suggestions (./suggestions). */
  suggest?: SuggestRecordWrites;
}) {
  const { baseId, tableId, win, undo, notify, broadcast, suggest } = input;
  const suggesting = () => !!suggest?.active();
  const keepAsSuggestion = async (job: () => Promise<void>) => {
    try {
      await job();
    } catch (e) {
      notify((e as Error).message || "That suggestion could not be saved", "error");
    }
  };
  const path = `/api/bases/${baseId}/tables/${tableId}`;

  async function writeCells(changes: CellChange[]): Promise<boolean> {
    if (!changes.length) return true;
    const previous = changes.map((c) => win.patch(c.id, c.cells));
    try {
      for (let i = 0; i < changes.length; i += 500) {
        const res = await apiPatch<{ records: RecordDTO[] }>(`${path}/records`, {
          records: changes.slice(i, i + 500),
        });
        for (const r of res.records) win.replace(r);
      }
      broadcast({ tableId, kind: "records", recordIds: changes.map((c) => String(c.id)) });
      return true;
    } catch (e) {
      for (const p of previous) if (p) win.replace(p);
      notify((e as Error).message || "That change could not be saved", "error");
      return false;
    }
  }

  /** Resolves true when the change stuck (or became a suggestion), false when it was reverted. */
  async function setCells(changes: CellChange[]): Promise<boolean> {
    if (suggesting()) {
      await keepAsSuggestion(() => suggest!.cells(changes, (id) => win.get(id) ?? undefined));
      return true;
    }
    const before: CellChange[] = changes.map((c) => {
      const record = win.get(c.id);
      return {
        id: c.id,
        cells: Object.fromEntries(Object.keys(c.cells).map((k) => [k, record?.cells[k] ?? null])),
      };
    });
    const ok = await writeCells(changes);
    if (ok) undo.push({ kind: "cells", tableId, before, after: changes });
    return ok;
  }

  async function create(rows: Record<string, unknown>[]): Promise<RecordDTO[]> {
    if (suggesting()) {
      await keepAsSuggestion(() => suggest!.create(rows));
      return [];
    }
    const out: RecordDTO[] = [];
    try {
      for (let i = 0; i < rows.length; i += 500) {
        const res = await apiPost<{ records: RecordDTO[] }>(`${path}/records`, {
          records: rows.slice(i, i + 500).map((cells) => ({ cells })),
        });
        out.push(...res.records);
      }
      undo.push({ kind: "create", tableId, ids: out.map((r) => r.id) });
      broadcast({ tableId, kind: "records", recordIds: out.map((r) => String(r.id)) });
    } catch (e) {
      notify((e as Error).message || "Could not add the record", "error");
    }
    return out;
  }

  async function remove(selection: { ids?: number[]; all?: unknown }, loaded: RecordDTO[]) {
    if (suggesting()) {
      const ids = selection.ids ?? loaded.map((r) => r.id);
      await keepAsSuggestion(() => suggest!.remove(ids));
      return 0;
    }
    try {
      const res = await apiPost<{ count: number }>(`${path}/records/bulk`, {
        action: "delete",
        selection,
      });
      if (loaded.length && loaded.length <= 1000)
        undo.push({ kind: "delete", tableId, records: loaded });
      broadcast({ tableId, kind: "records" });
      return res.count;
    } catch (e) {
      notify((e as Error).message || "Could not delete", "error");
      return 0;
    }
  }

  async function applyEntry(entry: UndoEntry, direction: "undo" | "redo") {
    if (entry.kind === "cells")
      return writeCells(direction === "undo" ? entry.before : entry.after);
    if (entry.kind === "delete") {
      if (direction === "undo")
        await apiPost(`${path}/records/restore`, { records: entry.records });
      else
        await apiPost(`${path}/records/bulk`, {
          action: "delete",
          selection: { ids: entry.records.map((r) => r.id) },
        });
      await win.reload();
      broadcast({ tableId, kind: "records" });
      return true;
    }
    if (direction === "undo") {
      await apiPost(`${path}/records/bulk`, { action: "delete", selection: { ids: entry.ids } });
      await win.reload();
      broadcast({ tableId, kind: "records" });
    }
    return true;
  }

  return {
    setCells,
    create,
    remove,
    async undoLast() {
      const entry = undo.takeUndo(tableId);
      if (!entry) return false;
      await applyEntry(entry, "undo").catch((e) => notify((e as Error).message, "error"));
      return true;
    },
    async redoLast() {
      const entry = undo.takeRedo(tableId);
      if (!entry) return false;
      await applyEntry(entry, "redo").catch((e) => notify((e as Error).message, "error"));
      return true;
    },
  };
}

export type RecordActions = ReturnType<typeof recordActions>;
