"use client";

import { EmptyState } from "@/ui/empty-state";
import { Plus } from "@/ui/icons";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BaseField, BaseTable, RecordDTO, ViewConfig } from "../../types";
import { useBase } from "../context";
import { cardFieldState } from "../grid/layout";
import type { RecordActions } from "../mutations";
import { recordColor } from "../record-color";
import { PAGE_SIZE, type RecordWindow } from "../records";
import { RecordCard } from "./card";

export function GalleryView({
  table,
  fields,
  config,
  win,
  actions,
  onOpenRecord,
}: {
  table: BaseTable;
  fields: BaseField[];
  config: ViewConfig;
  win: RecordWindow;
  actions: RecordActions;
  onOpenRecord: (id: number) => void;
}) {
  const { canEdit } = useBase();
  useSyncExternalStore(win.subscribe, win.getVersion, win.getVersion);
  const [shown, setShown] = useState(PAGE_SIZE);
  const sentinel = useRef<HTMLDivElement>(null);
  const total = win.total ?? 0;
  const primary = fields.find((f) => f.id === table.primaryFieldId);
  const cover = fields.find((f) => f.id === config.coverFieldId && f.type === "attachment") ?? null;
  const { shown: visible } = cardFieldState(fields, table, config, "gallery");
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);

  useEffect(() => win.ensure(0, Math.min(shown, total || shown)), [shown, total, win]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting))
        setShown((n) => Math.min(n + PAGE_SIZE, Math.max(total, PAGE_SIZE)));
    });
    io.observe(el);
    return () => io.disconnect();
  }, [total]);

  const records: RecordDTO[] = [];
  for (let i = 0; i < Math.min(shown, total); i++) {
    const r = win.at(i);
    if (r) records.push(r);
  }
  return (
    <div className="easel-scroll min-h-0 flex-1 overflow-y-auto" data-settled="true">
      {win.loaded() && total === 0 && !canEdit ? (
        <EmptyState
          compact
          title={
            win.spec.search || win.spec.filter?.conditions.length
              ? "No records match"
              : "No records yet"
          }
        />
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3 p-4">
        {records.map((r) => (
          <RecordCard
            key={r.id}
            record={r}
            primary={primary}
            fields={visible}
            cover={cover}
            color={recordColor(config, fieldMap, r)}
            onOpen={() => onOpenRecord(r.id)}
          />
        ))}
        {canEdit ? (
          <button
            type="button"
            onClick={async () => {
              const [created] = await actions.create([{}]);
              if (created) {
                win.append(created);
                onOpenRecord(created.id);
              }
            }}
            className="easel-hover flex min-h-[120px] items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-[var(--border-strong)] text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
          >
            <Plus size={15} aria-hidden /> New record
          </button>
        ) : null}
      </div>
      <div ref={sentinel} className="h-8" />
    </div>
  );
}
