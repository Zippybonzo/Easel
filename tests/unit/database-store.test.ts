import {
  type EditLog,
  type MoveLog,
  beginEdit,
  finishEdit,
  markReload,
  reloadIsStale,
  restoreValues,
  rollbackOf,
  snapshotValues,
} from "@/database/store";
import type { QueryResult, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const row = (id: string, values: Record<string, unknown>): RowDTO =>
  ({ id, title: id, icon: null, values }) as unknown as RowDTO;

const result = (rows: RowDTO[]): QueryResult => ({ rows, total: rows.length });

describe("optimistic edit rollback", () => {
  it("snapshots only the edited properties of the edited rows", () => {
    const current = result([row("a", { x: 1, y: 2 }), row("b", { x: 3 })]);
    const previous = snapshotValues(current, new Map([["a", { x: 10 }]]));
    expect([...previous]).toEqual([["a", { x: 1 }]]);
  });

  it("finds rows inside groups", () => {
    const current: QueryResult = {
      rows: [],
      total: 1,
      groups: [{ key: "g", label: "G", count: 1, rows: [row("a", { x: 1 })] } as any],
    };
    expect(snapshotValues(current, new Map([["a", { x: 2 }]])).get("a")).toEqual({ x: 1 });
  });

  it("restores the previous value when the edit is still the latest", () => {
    const log: EditLog = { seq: 0, last: new Map() };
    const before = result([row("a", { x: 1 })]);
    const edit = beginEdit(log, before, new Map([["a", { x: 2 }]]));
    const after = result([row("a", { x: 2 })]);
    const restore = rollbackOf(log, edit);
    expect(restoreValues(after, restore).rows[0]!.values).toEqual({ x: 1 });
  });

  it("leaves a value alone once a newer edit has replaced it", () => {
    const log: EditLog = { seq: 0, last: new Map() };
    const first = beginEdit(
      log,
      result([row("a", { x: 1, y: 1 })]),
      new Map([["a", { x: 2, y: 2 }]]),
    );
    beginEdit(log, result([row("a", { x: 2, y: 2 })]), new Map([["a", { x: 3 }]]));
    expect([...rollbackOf(log, first)]).toEqual([["a", { y: 1 }]]);
  });

  it("forgets finished edits without touching newer ones", () => {
    const log: EditLog = { seq: 0, last: new Map() };
    const first = beginEdit(log, null, new Map([["a", { x: 2 }]]));
    const second = beginEdit(log, null, new Map([["a", { x: 3 }]]));
    finishEdit(log, first);
    expect(log.last.size).toBe(1);
    finishEdit(log, second);
    expect(log.last.size).toBe(0);
  });
});

describe("reloads that race a card move", () => {
  it("accepts a reload when no move was around", () => {
    const log: MoveLog = { active: 0, seq: 4 };
    const mark = markReload(log);
    expect(reloadIsStale(log, mark)).toBe(false);
  });

  it("drops a reload that started while a move was in flight", () => {
    const log: MoveLog = { active: 1, seq: 4 };
    const mark = markReload(log);
    log.active = 0;
    log.seq += 1;
    expect(reloadIsStale(log, mark)).toBe(true);
  });

  it("drops a reload that a move started or finished during", () => {
    const log: MoveLog = { active: 0, seq: 4 };
    const mark = markReload(log);
    log.active = 1;
    log.seq += 1;
    expect(reloadIsStale(log, mark)).toBe(true);
    log.active = 0;
    log.seq += 1;
    expect(reloadIsStale(log, mark)).toBe(true);
  });

  it("drops a reload that is answered while a move is still in flight", () => {
    const log: MoveLog = { active: 0, seq: 4 };
    const mark = markReload(log);
    log.active = 1;
    expect(reloadIsStale(log, mark)).toBe(true);
  });
});
