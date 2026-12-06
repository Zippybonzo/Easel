"use client";

import { apiPost } from "@/lib/fetcher";
import { evaluateFilter, isGroup } from "../filter-eval";
import type {
  BaseField,
  FilterCondition,
  FilterGroup,
  GroupInfo,
  QueryResult,
  RecordDTO,
  SortSpec,
} from "../types";

export const PAGE_SIZE = 100;

export type QuerySpec = {
  filter: FilterGroup | null;
  sorts: SortSpec[];
  groupBy: { fieldId: string; dir: "asc" | "desc" } | null;
  search: string;
  extraFilter?: FilterGroup | null;
};

/**
 * Holds the records a view has loaded, by position, fetched a page at a time as the grid
 * scrolls. Positions never shift underneath an edit: new records go at the end and deletes
 * reload, so a 100k-row view only ever keeps the pages someone has looked at.
 */
export class RecordWindow {
  total: number | null = null;
  groups: GroupInfo[] | null = null;
  /** The view's column summaries, asked for per group too. Set by the grid; not part of the
   * query's identity, so changing a summary refetches the groups without dropping the rows. */
  groupAggregates: Record<string, string> | undefined;
  error: string | null = null;
  private pages = new Map<number, RecordDTO[]>();
  private inflight = new Map<number, Promise<void>>();
  private byId = new Map<number, RecordDTO>();
  private listeners = new Set<() => void>();
  private generation = 0;
  version = 0;

  constructor(
    readonly baseId: string,
    readonly tableId: string,
    readonly spec: QuerySpec,
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getVersion = () => this.version;

  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private async fetchPage(page: number, generation: number) {
    const res = await apiPost<QueryResult>(
      `/api/bases/${this.baseId}/tables/${this.tableId}/query`,
      {
        filter: this.spec.filter,
        extraFilter: this.spec.extraFilter ?? null,
        sorts: this.spec.sorts,
        groupBy: this.spec.groupBy,
        search: this.spec.search || undefined,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        withTotal: this.total === null || page === 0,
        withGroups: !!this.spec.groupBy && (this.groups === null || page === 0 || this.groupsStale),
        groupAggregates: this.spec.groupBy ? this.groupAggregates : undefined,
      },
    );
    if (generation !== this.generation) return;
    if (res.total >= 0) this.total = res.total;
    if (res.groups) {
      this.groups = res.groups;
      this.groupsStale = false;
    }
    this.pages.set(page, res.records);
    for (const r of res.records) this.byId.set(r.id, r);
    this.error = null;
    this.emit();
  }

  ensure(start: number, end: number) {
    const first = Math.max(0, Math.floor(start / PAGE_SIZE));
    const last = Math.max(first, Math.floor(Math.max(start, end - 1) / PAGE_SIZE));
    for (let p = first; p <= last; p++) this.load(p);
  }

  load(page: number): Promise<void> {
    if (this.pages.has(page)) return Promise.resolve();
    if (this.total !== null && page * PAGE_SIZE >= this.total && page > 0) return Promise.resolve();
    const existing = this.inflight.get(page);
    if (existing) return existing;
    const generation = this.generation;
    const promise = this.fetchPage(page, generation)
      .catch((e: Error) => {
        if (generation !== this.generation) return;
        this.error = e.message || "Could not load records";
        this.emit();
      })
      .finally(() => this.inflight.delete(page));
    this.inflight.set(page, promise);
    return promise;
  }

  /** Loads every page covering [start, end) and resolves with those records. */
  async range(start: number, end: number): Promise<RecordDTO[]> {
    const first = Math.floor(start / PAGE_SIZE);
    const last = Math.floor(Math.max(start, end - 1) / PAGE_SIZE);
    const loads: Promise<void>[] = [];
    for (let p = first; p <= last; p++) loads.push(this.load(p));
    await Promise.all(loads);
    const out: RecordDTO[] = [];
    for (let i = start; i < end; i++) {
      const r = this.at(i);
      if (r) out.push(r);
    }
    return out;
  }

  at(index: number): RecordDTO | undefined {
    return this.pages.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE];
  }

  get(id: number): RecordDTO | undefined {
    return this.byId.get(id);
  }

  indexOf(id: number): number {
    for (const [page, records] of this.pages) {
      const i = records.findIndex((r) => r.id === id);
      if (i >= 0) return page * PAGE_SIZE + i;
    }
    return -1;
  }

  loaded(): boolean {
    return this.total !== null;
  }

  /** Optimistic cell change; returns the previous record so a failure can roll back. */
  patch(id: number, cells: Record<string, unknown>): RecordDTO | undefined {
    const prev = this.byId.get(id);
    if (!prev) return undefined;
    this.replace({ ...prev, cells: { ...prev.cells, ...cells } });
    return prev;
  }

  replace(record: RecordDTO) {
    this.byId.set(record.id, record);
    for (const [page, records] of this.pages) {
      const i = records.findIndex((r) => r.id === record.id);
      if (i >= 0) {
        const next = records.slice();
        next[i] = record;
        this.pages.set(page, next);
      }
    }
    this.emit();
  }

  /** A record created here goes at the end until the next reload sorts it in. */
  append(record: RecordDTO) {
    const total = this.total ?? 0;
    const page = Math.floor(total / PAGE_SIZE);
    const list = this.pages.get(page) ?? (total % PAGE_SIZE === 0 ? [] : null);
    if (list) this.pages.set(page, [...list, record]);
    this.byId.set(record.id, record);
    this.total = total + 1;
    if (this.groups) this.groups = null;
    this.emit();
  }

  /** Cells peers changed recently, for a brief highlight: "recordId:fieldId" → colour. */
  flashes = new Map<string, { color: string; until: number }>();
  private refetchTimer: ReturnType<typeof setTimeout> | null = null;

  /** Re-runs the current window query once, coalescing bursts of remote changes. */
  /** Group headers are out of date (a summary changed); the next fetch brings them again. */
  groupsStale = false;

  scheduleRefetch() {
    if (this.refetchTimer) return;
    this.refetchTimer = setTimeout(() => {
      this.refetchTimer = null;
      void this.refetchLoaded();
    }, 300);
  }

  /** Quietly refreshes the pages already loaded, keeping positions stable. */
  async refetchLoaded() {
    const pages = [...this.pages.keys()];
    this.generation++;
    const generation = this.generation;
    this.inflight.clear();
    await Promise.all(
      (pages.length ? pages : [0]).map((p) => this.fetchPage(p, generation).catch(() => {})),
    );
  }

  /**
   * Applies a change someone else committed. Loaded records are patched in place (except the
   * cell being edited here); changes that could move a record in this view refetch the window.
   */
  applyRemote(
    delta: {
      kind: string;
      records?: { id: string; values?: Record<string, unknown>; [k: string]: unknown }[];
      ids?: string[];
    },
    fields: Map<string, BaseField>,
    editing: { recordId: number; fieldId: string } | null,
    color: string,
  ) {
    if (delta.kind === "resync" || delta.kind === "delete" || delta.kind === "reorder") {
      this.scheduleRefetch();
      return;
    }
    if (delta.kind !== "upsert" || !delta.records) return;
    const watched = new Set<string>([
      ...this.spec.sorts.map((s) => s.fieldId),
      ...(this.spec.groupBy ? [this.spec.groupBy.fieldId] : []),
      ...filterFields(this.spec.filter),
      ...filterFields(this.spec.extraFilter ?? null),
    ]);
    const until = Date.now() + 1200;
    let refetch = false;
    for (const incoming of delta.records) {
      const id = Number(incoming.id);
      const values = incoming.values ?? {};
      const current = this.byId.get(id);
      if (!current) {
        if (evaluateFilter(this.spec.filter, values, fields)) refetch = true;
        continue;
      }
      const cells = { ...current.cells };
      for (const [fieldId, value] of Object.entries(values)) {
        if (editing && editing.recordId === id && editing.fieldId === fieldId) continue;
        if (JSON.stringify(cells[fieldId]) !== JSON.stringify(value)) {
          this.flashes.set(`${id}:${fieldId}`, { color, until });
          if (watched.has(fieldId)) refetch = true;
        }
        cells[fieldId] = value;
      }
      this.replace({
        ...current,
        cells,
        updatedAt: typeof incoming.updatedAt === "string" ? incoming.updatedAt : current.updatedAt,
      });
    }
    if (refetch || this.spec.search) this.scheduleRefetch();
    // Re-render once the highlight has run its course so it clears.
    if (this.flashes.size) setTimeout(() => this.emit(), 1300);
  }

  /** Drops everything and reloads from the server (after deletes, imports, sorts). */
  reload() {
    this.generation++;
    this.pages.clear();
    this.inflight.clear();
    this.byId.clear();
    this.groups = null;
    const previous = this.total;
    this.total = null;
    this.emit();
    this.total = previous;
    return this.load(0);
  }
}

function filterFields(filter: FilterGroup | null): string[] {
  if (!filter) return [];
  return filter.conditions.flatMap((c) =>
    isGroup(c) ? filterFields(c) : [(c as FilterCondition).fieldId],
  );
}
