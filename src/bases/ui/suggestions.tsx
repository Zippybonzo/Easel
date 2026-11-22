"use client";

import type { Room } from "@/collab/room";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/time";
import {
  announceSuggestions,
  loadSuggestions,
  resolveSuggestionOn,
  suggestChange,
  useEditMode,
  useSuggestionsOf,
} from "@/suggestions/client";
import type { SuggestionDTO } from "@/suggestions/types";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { Check, PenLine, X } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useHoverOpen } from "@/ui/suggestions/hover-open";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { BaseField, RecordDTO } from "../types";
import { CellView } from "./cell-view";
import { type BaseSuggestions, useBase } from "./context";
import type { CellChange } from "./mutations";

/**
 * Suggestions on a base's records (docs/suggestions.md): the same idea as a database's. In
 * Suggesting mode the grid's writes become suggestions; a cell with one waiting carries a chip
 * to review it, and the toolbar lists them all.
 */

export type SuggestRecordWrites = {
  active: () => boolean;
  cells: (changes: CellChange[], before: (id: number) => RecordDTO | undefined) => Promise<void>;
  create: (rows: Record<string, unknown>[]) => Promise<void>;
  remove: (ids: number[]) => Promise<void>;
};

export function useBaseSuggestions(input: {
  baseId: string;
  tableId: string;
  canEdit: boolean;
  room: Room<any>;
  refetch: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const { payload } = useSuggestionsOf(input.baseId);
  const rights = payload?.rights ?? { suggest: input.canEdit, resolve: input.canEdit };
  const [mode] = useEditMode(input.baseId, { edit: input.canEdit, suggest: rights.suggest });
  const suggesting = mode === "suggesting" && rights.suggest;
  const live = useRef({ ...input, suggesting });
  live.current = { ...input, suggesting };

  const changed = () => {
    live.current.room.broadcast("suggestions-changed", { pageId: live.current.baseId });
    announceSuggestions(live.current.baseId);
  };

  useEffect(
    () => input.room.on("suggestions-changed", () => void loadSuggestions(live.current.baseId)),
    [input.room],
  );

  const writes = useMemo<SuggestRecordWrites>(
    () => ({
      active: () => live.current.suggesting,
      cells: async (changes, before) => {
        const { baseId, tableId } = live.current;
        for (const change of changes) {
          const record = before(change.id);
          for (const [fieldId, after] of Object.entries(change.cells))
            await suggestChange(baseId, {
              op: "update",
              tableId,
              targetId: String(change.id),
              fieldId,
              before: record?.cells[fieldId] ?? null,
              after,
            });
        }
        changed();
      },
      create: async (rows) => {
        const { baseId, tableId } = live.current;
        for (const cells of rows)
          await suggestChange(baseId, {
            op: "create",
            tableId,
            key: crypto.randomUUID(),
            after: cells,
          });
        changed();
        toast(
          rows.length === 1 ? "Suggested a new record" : `Suggested ${rows.length} new records`,
        );
      },
      remove: async (ids) => {
        const { baseId, tableId } = live.current;
        for (const id of ids)
          await suggestChange(baseId, { op: "delete", tableId, targetId: String(id) });
        changed();
        toast(
          ids.length === 1
            ? "Suggested removing this record"
            : `Suggested removing ${ids.length} records`,
        );
      },
    }),
    [toast],
  );

  const value = useMemo<BaseSuggestions | undefined>(() => {
    if (!payload) return undefined;
    const byCell = new Map<string, SuggestionDTO[]>();
    const removing = new Map<string, SuggestionDTO[]>();
    const all = payload.suggestions.filter((s) => s.target === "record");
    for (const s of all) {
      if (!s.targetId || !s.tableId) continue;
      if (s.op === "update" && s.fieldId) {
        const key = `${s.tableId}:${s.targetId}:${s.fieldId}`;
        byCell.set(key, [...(byCell.get(key) ?? []), s]);
      } else if (s.op === "delete") {
        const key = `${s.tableId}:${s.targetId}`;
        removing.set(key, [...(removing.get(key) ?? []), s]);
      }
    }
    return {
      byCell,
      removing,
      all,
      canResolve: rights.resolve,
      resolve: async (id, action) => {
        const res = await resolveSuggestionOn(live.current.baseId, id, action);
        if (!res.ok) {
          toast(res.message, { tone: "error" });
          return;
        }
        changed();
        if (action === "accept") await live.current.refetch();
      },
    };
  }, [payload, rights.resolve, toast]);

  return { writes, value, suggesting, mode };
}

/** A record restricted to other people, in comment mode: they read it and suggest. */
export const lockedFor = (record: RecordDTO | null | undefined): boolean =>
  !!record?.restricted && !record.restricted.member && record.restricted.mode === "comment";

function Row({
  s,
  me,
  canResolve,
  onResolve,
  children,
}: {
  s: SuggestionDTO;
  me: string;
  canResolve: boolean;
  onResolve: (id: string, action: "accept" | "reject") => void;
  children: ReactNode;
}) {
  const mine = s.author.id === me;
  return (
    <div className="easel-hover flex flex-col gap-1 rounded-[6px] px-1.5 py-1.5 hover:bg-[var(--bg-hover)]">
      <div className="flex items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
          <Avatar name={s.author.name} src={s.author.avatarUrl} userId={s.author.id} size={16} />
          <span className="truncate font-medium text-[var(--text-primary)]">
            {mine ? "You" : s.author.name}
          </span>
          <span className="shrink-0" suppressHydrationWarning>
            · {relativeTime(s.updatedAt)}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {canResolve ? (
            <Tooltip label="Accept">
              <button
                type="button"
                className="suggest-button suggest-button--accept"
                aria-label="Accept suggestion"
                onClick={() => onResolve(s.id, "accept")}
              >
                <Check size={14} />
              </button>
            </Tooltip>
          ) : null}
          {canResolve || mine ? (
            <Tooltip label={mine ? "Withdraw" : "Reject"}>
              <button
                type="button"
                className="suggest-button"
                aria-label={mine ? "Withdraw suggestion" : "Reject suggestion"}
                onClick={() => onResolve(s.id, "reject")}
              >
                <X size={14} />
              </button>
            </Tooltip>
          ) : null}
        </span>
      </div>
      <div className="min-w-0 text-[13px]">{children}</div>
    </div>
  );
}

/** A grid cell with suggestions waiting, or your own suggested value while you suggest. */
export function SuggestedRecordCell({
  tableId,
  record,
  field,
  wrap,
  children,
}: {
  tableId: string;
  record: RecordDTO;
  field: BaseField;
  wrap?: boolean;
  children: ReactNode;
}) {
  const { suggestions, suggesting } = useBase();
  const me = useWorkspace().user.id;
  const { open, setOpen, trigger, content } = useHoverOpen();
  const list = suggestions?.byCell.get(`${tableId}:${record.id}:${field.id}`);
  if (!list?.length || !suggestions) return <>{children}</>;
  const mine = list.find((s) => s.author.id === me);
  const others = list.filter((s) => s !== mine);
  const showMine = suggesting && !!mine;
  const first = list[0]!;
  return (
    <div
      className={cn(
        "suggest-cell",
        showMine && "suggest-cell--mine",
        others.length > 0 && "suggest-cell--theirs",
      )}
    >
      <span className="suggest-cell-value">
        {showMine ? <CellView field={field} value={mine!.after} wrap={wrap} /> : children}
      </span>
      {others.length > 0 || !suggesting ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="suggest-cell-chip"
              {...trigger}
              onMouseDown={(e) => e.stopPropagation()}
              aria-label={`${list.length} suggested ${list.length === 1 ? "change" : "changes"} to ${field.name}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Avatar
                name={first.author.name}
                src={first.author.avatarUrl}
                userId={first.author.id}
                size={14}
              />
              {list.length > 1 ? list.length : <PenLine size={10} />}
            </button>
          </PopoverTrigger>
          <PopoverContent
            {...content}
            onOpenAutoFocus={(e) => e.preventDefault()}
            // A grid takes focus on any press; that isn't a reason to close the card.
            onFocusOutside={(e) => e.preventDefault()}
            align="end"
            className="w-[300px] p-1.5"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="px-1.5 pb-1 pt-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
              Suggested {field.name}
            </div>
            <div className="mb-1 flex items-center gap-1.5 px-1.5 py-1 text-[13px]">
              <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">Now</span>
              <span className="suggest-pop-old min-w-0 truncate">
                <CellView field={field} value={record.cells[field.id]} />
              </span>
            </div>
            {list.map((s) => (
              <Row
                key={s.id}
                s={s}
                me={me}
                canResolve={suggestions.canResolve}
                onResolve={(id, action) => {
                  void suggestions.resolve(id, action);
                  if (list.length === 1) setOpen(false);
                }}
              >
                <span className="suggest-pop-new inline-block max-w-full px-1.5 py-0.5">
                  <CellView field={field} value={s.after} />
                </span>
              </Row>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

/** The toolbar's list of every open suggestion on this table. */
export function BaseSuggestionsButton({ tableId }: { tableId: string }) {
  const { suggestions, fieldsOf, table } = useBase();
  const [open, setOpen] = useState(false);
  const me = useWorkspace().user.id;
  const list = (suggestions?.all ?? []).filter((s) => s.tableId === tableId);
  if (!suggestions || !list.length) return null;
  const fields = new Map(fieldsOf(tableId).map((f) => [f.id, f]));
  const primary = fields.get(table(tableId)?.primaryFieldId ?? "");
  const describe = (s: SuggestionDTO): ReactNode => {
    if (s.op === "create") {
      const cells = (s.after ?? {}) as Record<string, unknown>;
      return (
        <>
          New record
          {primary && cells[primary.id] !== undefined ? (
            <span className="suggest-pop-new ml-1 px-1">
              <CellView field={primary} value={cells[primary.id]} />
            </span>
          ) : null}
        </>
      );
    }
    if (s.op === "delete") return <>Remove record #{s.targetId}</>;
    const field = s.fieldId ? fields.get(s.fieldId) : undefined;
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        <span className="font-medium">#{s.targetId}</span>
        <span className="text-[var(--text-tertiary)]">· {field?.name ?? "A field"}</span>
        {field ? (
          <>
            <span className="suggest-pop-old max-w-[120px] truncate">
              <CellView field={field} value={s.before} />
            </span>
            <span className="text-[var(--text-tertiary)]">→</span>
            <span className="suggest-pop-new max-w-[140px] truncate px-1">
              <CellView field={field} value={s.after} />
            </span>
          </>
        ) : null}
      </span>
    );
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label="Suggested changes">
        <PopoverTrigger asChild>
          <button
            type="button"
            className="easel-mode-switch"
            data-mode="suggesting"
            aria-label={`${list.length} suggestions`}
          >
            <PenLine size={14} />
            <span className="tabular-nums">{list.length}</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        className="w-[380px] p-1.5"
        onFocusOutside={(e) => e.preventDefault()}
      >
        <div className="flex items-center px-1.5 pb-1.5 pt-0.5">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            {list.length} {list.length === 1 ? "suggestion" : "suggestions"}
          </span>
          {suggestions.canResolve ? (
            <span className="ml-auto flex gap-1">
              <button
                type="button"
                className="suggest-button suggest-button--accept"
                onClick={() => {
                  for (const s of list) void suggestions.resolve(s.id, "accept");
                }}
              >
                Accept all
              </button>
              <button
                type="button"
                className="suggest-button"
                onClick={() => {
                  for (const s of list) void suggestions.resolve(s.id, "reject");
                }}
              >
                Reject all
              </button>
            </span>
          ) : null}
        </div>
        <div className="easel-scroll flex max-h-[360px] flex-col overflow-y-auto">
          {list.map((s) => (
            <Row
              key={s.id}
              s={s}
              me={me}
              canResolve={suggestions.canResolve}
              onResolve={(id, action) => void suggestions.resolve(id, action)}
            >
              {describe(s)}
            </Row>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
