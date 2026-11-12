"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ChevronLeft, ChevronRight } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { BaseField, BaseTable, QueryResult, RecordDTO, ViewConfig } from "../../types";
import { useBase } from "../context";
import type { RecordActions } from "../mutations";
import type { QuerySpec } from "../records";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function CalendarView({
  table,
  fields,
  config,
  onConfig,
  spec,
  actions,
  onOpenRecord,
}: {
  table: BaseTable;
  fields: BaseField[];
  config: ViewConfig;
  onConfig: (p: Partial<ViewConfig>) => void;
  spec: QuerySpec;
  actions: RecordActions;
  onOpenRecord: (id: number) => void;
}) {
  const { baseId, canEdit, dataVersion } = useBase();
  const { toast } = useToast();
  const dates = fields.filter((f) => ["date", "created_time", "modified_time"].includes(f.type));
  const dateField = fields.find((f) => f.id === config.dateFieldId) ?? null;
  const primary = fields.find((f) => f.id === table.primaryFieldId);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  });
  const [records, setRecords] = useState<RecordDTO[]>([]);
  const [dragging, setDragging] = useState<number | null>(null);
  const days = useMemo(() => {
    const first = new Date(month);
    const offset = (first.getUTCDay() + 6) % 7;
    const start = new Date(first.getTime() - offset * 86_400_000);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getTime() + i * 86_400_000));
  }, [month]);
  const from = ymd(days[0]!);
  const to = ymd(days[41]!);

  const load = useCallback(async () => {
    if (!dateField) return;
    const res = await apiPost<QueryResult>(`/api/bases/${baseId}/tables/${table.id}/query`, {
      filter: spec.filter,
      extraFilter: {
        op: "and",
        conditions: [
          {
            fieldId: dateField.id,
            operator: "is_on_or_after",
            value: { mode: "exact", date: from },
          },
          {
            fieldId: dateField.id,
            operator: "is_on_or_before",
            value: { mode: "exact", date: to },
          },
        ],
      },
      sorts: [{ fieldId: dateField.id, dir: "asc" }],
      search: spec.search || undefined,
      limit: 500,
    });
    setRecords(res.records);
  }, [dateField?.id, baseId, table.id, spec, from, to]);
  useEffect(() => {
    load().catch((e: Error) =>
      toast(e.message || "Could not load this month’s records", { tone: "error" }),
    );
  }, [load, dataVersion, toast]);

  if (!dateField)
    return (
      <EmptyState
        title="Choose a date field"
        description={
          dates.length
            ? "Records are placed on the calendar by a date field."
            : "Add a date field to this table first."
        }
        action={
          dates.length ? (
            <Select
              value=""
              placeholder="Choose a field"
              onValueChange={(v) => onConfig({ dateFieldId: v })}
              options={dates.map((f) => ({ value: f.id, label: f.name }))}
              className="h-8 min-w-[200px] justify-between shadow-[inset_0_0_0_1px_var(--border)]"
            />
          ) : null
        }
      />
    );

  const byDay = new Map<string, RecordDTO[]>();
  for (const r of records) {
    const v = r.cells[dateField.id];
    if (typeof v !== "string") continue;
    const key = v.length === 10 ? v : ymd(new Date(v));
    byDay.set(key, [...(byDay.get(key) ?? []), r]);
  }
  const today = ymd(
    new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())),
  );
  const editable = canEdit && dateField.type === "date";

  return (
    <div className="flex min-h-0 flex-1 flex-col p-4">
      <div className="mb-3 flex min-h-7 items-center gap-2">
        <h2 className="min-w-0 truncate text-[16px] font-semibold tabular-nums">
          {month.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Select
            value={dateField.id}
            onValueChange={(v) => onConfig({ dateFieldId: v })}
            options={dates.map((f) => ({ value: f.id, label: f.name }))}
            className="h-7 text-[var(--text-secondary)]"
          />
          <Button
            size="sm"
            variant="subtle"
            onClick={() =>
              setMonth(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), 1)))
            }
          >
            Today
          </Button>
          <Tooltip label="Previous month">
            <Button
              size="icon"
              variant="subtle"
              aria-label="Previous month"
              onClick={() =>
                setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)))
              }
            >
              <ChevronLeft size={16} />
            </Button>
          </Tooltip>
          <Tooltip label="Next month">
            <Button
              size="icon"
              variant="subtle"
              aria-label="Next month"
              onClick={() =>
                setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1)))
              }
            >
              <ChevronRight size={16} />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-7 border-l border-t border-[var(--border)] text-[12px] font-medium text-[var(--text-tertiary)]">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div
            key={d}
            className="flex h-6 items-center justify-end truncate border-b border-r border-[var(--border)] px-2"
          >
            {d}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 border-l border-[var(--border)]">
        {days.map((d) => {
          const key = ymd(d);
          const list = byDay.get(key) ?? [];
          const inMonth = d.getUTCMonth() === month.getUTCMonth();
          return (
            <div
              key={key}
              onDragOver={(e) => editable && dragging !== null && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging === null) return;
                const id = dragging;
                setDragging(null);
                setRecords((rs) =>
                  rs.map((r) =>
                    r.id === id ? { ...r, cells: { ...r.cells, [dateField.id]: key } } : r,
                  ),
                );
                void actions.setCells([{ id, cells: { [dateField.id]: key } }]).then(load);
              }}
              onDoubleClick={async () => {
                if (!editable) return;
                const [created] = await actions.create([{ [dateField.id]: key }]);
                if (created) {
                  await load();
                  onOpenRecord(created.id);
                }
              }}
              className={cn(
                "flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-r border-[var(--border)] p-1",
                !inMonth && "bg-[var(--bg-sidebar)]",
              )}
            >
              <span
                className={cn(
                  "mb-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center self-end rounded-full px-1 text-[12px] tabular-nums",
                  key === today
                    ? "bg-[var(--accent)] font-medium text-white"
                    : inMonth
                      ? "text-[var(--text-secondary)]"
                      : "text-[var(--text-tertiary)]",
                )}
              >
                {d.getUTCDate()}
              </span>
              <div className="easel-scroll flex min-h-0 flex-col gap-0.5 overflow-y-auto">
                {list.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    draggable={editable}
                    onDragStart={() => setDragging(r.id)}
                    onClick={() => onOpenRecord(r.id)}
                    title={primary ? String(r.cells[primary.id] ?? "") || undefined : undefined}
                    className="easel-hover h-5 shrink-0 truncate rounded-[4px] bg-[var(--accent-bg)] px-1.5 text-left text-[12px] text-[var(--text-primary)] hover:brightness-95"
                  >
                    {primary ? String(r.cells[primary.id] ?? "") || "Unnamed record" : `#${r.id}`}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {editable ? (
        <p className="mt-2 shrink-0 text-[12px] text-[var(--text-tertiary)] max-sm:hidden">
          Double-click a day to add a record; drag records between days to reschedule.
        </p>
      ) : null}
    </div>
  );
}
