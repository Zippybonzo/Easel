"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { EmptyState } from "@/ui/empty-state";
import { Plus } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type {
  BaseField,
  BaseTable,
  FilterGroup,
  QueryResult,
  RecordDTO,
  ViewConfig,
} from "../../types";
import { useBase } from "../context";
import { cardFieldState } from "../grid/layout";
import type { RecordActions } from "../mutations";
import { recordColor } from "../record-color";
import type { RecordWindow } from "../records";
import { RecordCard } from "./card";

const PAGE = 50;

type Column = { key: string | null; records: RecordDTO[]; total: number; loading: boolean };

export function KanbanView({
  table,
  fields,
  config,
  onConfig,
  win,
  actions,
  onOpenRecord,
}: {
  table: BaseTable;
  fields: BaseField[];
  config: ViewConfig;
  onConfig: (p: Partial<ViewConfig>) => void;
  win: RecordWindow;
  actions: RecordActions;
  onOpenRecord: (id: number) => void;
}) {
  const { baseId, canEdit } = useBase();
  const { toast } = useToast();
  const selects = fields.filter((f) => f.type === "single_select");
  const stack =
    fields.find((f) => f.id === config.stackFieldId && f.type === "single_select") ?? null;
  const primary = fields.find((f) => f.id === table.primaryFieldId);
  const { shown } = cardFieldState(fields, table, config, "kanban");
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);
  const [columns, setColumns] = useState<Column[]>([]);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<string | null | undefined>(undefined);
  // Moves in flight: the window emits for each optimistic write, so reloads wait for them.
  const inFlight = useRef(0);
  // Each load takes a number; only the newest one may set the columns, so a slow response
  // from an older load cannot overwrite a newer one.
  const loadSeq = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loaded = useRef(false);
  const version = useSyncExternalStore(win.subscribe, win.getVersion, win.getVersion);

  const keys: (string | null)[] = stack
    ? [null, ...(stack.config.options ?? []).map((o) => o.id)]
    : [];

  const fetchColumn = useCallback(
    async (key: string | null, offset: number) => {
      if (!stack) return { records: [], total: 0 };
      const extra: FilterGroup = {
        op: "and",
        conditions: [
          key
            ? { fieldId: stack.id, operator: "is", value: key }
            : { fieldId: stack.id, operator: "is_empty" },
        ],
      };
      const res = await apiPost<QueryResult>(`/api/bases/${baseId}/tables/${table.id}/query`, {
        filter: win.spec.filter,
        extraFilter: extra,
        sorts: win.spec.sorts,
        search: win.spec.search || undefined,
        offset,
        limit: PAGE,
        withTotal: offset === 0,
      });
      return { records: res.records, total: res.total };
    },
    [stack?.id, stack?.config.options, baseId, table.id, win],
  );

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const results = await Promise.all(
      keys.map((k) => fetchColumn(k, 0).catch(() => ({ records: [], total: 0 }))),
    );
    if (seq !== loadSeq.current) return;
    setColumns(
      keys.map((k, i) => ({
        key: k,
        records: results[i]!.records,
        total: results[i]!.total,
        loading: false,
      })),
    );
  }, [JSON.stringify(keys), fetchColumn]);

  // The first load runs at once; after that, a burst of window changes reloads the columns once
  // it settles (300 ms of quiet). A move in flight reloads when it finishes instead.
  useEffect(() => {
    if (!loaded.current) {
      loaded.current = true;
      void load();
      return;
    }
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      reloadTimer.current = null;
      if (inFlight.current === 0) void load();
    }, 300);
  }, [load, version]);
  useEffect(
    () => () => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
    },
    [],
  );

  if (!stack)
    return (
      <EmptyState
        title="Choose a field to stack cards by"
        description={
          selects.length
            ? "Kanban columns come from a single select field’s options."
            : "Add a single select field to this table first."
        }
        action={
          selects.length ? (
            <Select
              value=""
              placeholder="Choose a field"
              onValueChange={(v) => onConfig({ stackFieldId: v })}
              options={selects.map((f) => ({ value: f.id, label: f.name }))}
              className="h-8 min-w-[200px] justify-between shadow-[inset_0_0_0_1px_var(--border)]"
            />
          ) : null
        }
      />
    );

  const move = async (id: number, to: string | null) => {
    const from = columns.find((c) => c.records.some((r) => r.id === id));
    if (!from || from.key === to) return;
    const record = from.records.find((r) => r.id === id)!;
    const moved = { ...record, cells: { ...record.cells, [stack.id]: to } };
    setColumns((cols) =>
      cols.map((c) =>
        c.key === from.key
          ? { ...c, records: c.records.filter((r) => r.id !== id), total: c.total - 1 }
          : c.key === to
            ? { ...c, records: [moved, ...c.records], total: c.total + 1 }
            : c,
      ),
    );
    win.patch(id, { [stack.id]: to });
    inFlight.current++;
    try {
      await actions.setCells([{ id, cells: { [stack.id]: to } }]);
    } finally {
      inFlight.current--;
      // Reload once the last move settles, either way: when the save was reverted, the card
      // goes back to its column. Earlier moves' reloads would only be overtaken by this one.
      if (inFlight.current === 0) void load();
    }
  };

  return (
    <div className="easel-scroll flex min-h-0 flex-1 gap-3 overflow-x-auto p-4" data-settled="true">
      {!stack.config.options?.length && columns.every((c) => !c.total) ? (
        <EmptyState
          className="flex-1"
          title={`“${stack.name}” has no options yet`}
          description="Add options to the field and each one becomes a column."
        />
      ) : null}
      {columns.map((col) => {
        const option = stack.config.options?.find((o) => o.id === col.key);
        if (!col.key && !col.total) return null;
        return (
          <section
            key={col.key ?? "none"}
            aria-label={option?.name ?? "No value"}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              setOver(col.key);
            }}
            onDragLeave={() => setOver(undefined)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(undefined);
              if (dragging !== null) void move(dragging, col.key);
              setDragging(null);
            }}
            className={cn(
              "flex w-[272px] shrink-0 flex-col rounded-[8px] p-1.5 transition-colors",
              over === col.key ? "bg-[var(--bg-active)]" : "bg-[var(--bg-sidebar)]",
            )}
          >
            <header className="flex h-8 shrink-0 items-center gap-2 px-1.5">
              <span className="flex min-w-0">
                {option ? (
                  <Chip color={option.color}>{option.name}</Chip>
                ) : (
                  <span className="truncate text-[14px] text-[var(--text-secondary)]">
                    No {stack.name}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
                {col.total.toLocaleString()}
              </span>
            </header>
            <div className="easel-scroll flex min-h-[40px] flex-1 flex-col gap-2 overflow-y-auto p-0.5">
              {col.records.map((r) => (
                <RecordCard
                  key={r.id}
                  record={r}
                  primary={primary}
                  fields={shown}
                  compact
                  color={recordColor(config, fieldMap, r)}
                  draggable={canEdit}
                  dragging={dragging === r.id}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    // A frame later, so the drag image is the card as it was, not dimmed.
                    requestAnimationFrame(() => setDragging(r.id));
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(undefined);
                  }}
                  onOpen={() => onOpenRecord(r.id)}
                />
              ))}
              {col.records.length < col.total ? (
                <Button
                  size="sm"
                  variant="subtle"
                  className="shrink-0"
                  onClick={async () => {
                    try {
                      const more = await fetchColumn(col.key, col.records.length);
                      setColumns((cols) =>
                        cols.map((c) =>
                          c.key === col.key
                            ? { ...c, records: [...c.records, ...more.records] }
                            : c,
                        ),
                      );
                    } catch (e) {
                      toast((e as Error).message || "Could not load more records", {
                        tone: "error",
                      });
                    }
                  }}
                >
                  Load more
                </Button>
              ) : null}
            </div>
            {canEdit ? (
              <button
                type="button"
                onClick={async () => {
                  const [created] = await actions.create([{ [stack.id]: col.key }]);
                  if (created) {
                    setColumns((cols) =>
                      cols.map((c) =>
                        c.key === col.key
                          ? { ...c, records: [...c.records, created], total: c.total + 1 }
                          : c,
                      ),
                    );
                    onOpenRecord(created.id);
                  }
                }}
                className="easel-hover mt-1 flex h-[30px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
              >
                <Plus size={15} aria-hidden /> New record
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
