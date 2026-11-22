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
import { Avatar } from "@/ui/avatar";
import { Check, PenLine, X } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useHoverOpen } from "@/ui/suggestions/hover-open";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { SuggestWrites } from "../store";
import type { PropertyDTO, RowDTO } from "../types";
import { type DatabaseSuggestions, useDatabase } from "./context";

/**
 * Suggestions on a database's rows (docs/suggestions.md): Suggesting mode turns every write the
 * store makes into a suggestion, cells with one waiting carry a chip to review it, and the
 * toolbar's panel lists them all, new and removed rows included.
 */

const PAGE_PATH = /^\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/;

export function useDatabaseSuggestions(input: {
  databaseId: string;
  sourceId: string;
  canEdit: boolean;
  room: Room<any>;
  rowById: (id: string) => RowDTO | undefined;
  titlePropertyId: string | null;
  reloadRows: () => Promise<void>;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const pathname = usePathname();
  // A database inside a page follows the page's mode; a full-page database has its own.
  const modePage = pathname.match(PAGE_PATH)?.[1] ?? input.databaseId;
  const { payload } = useSuggestionsOf(input.disabled ? null : input.sourceId);
  const rights = payload?.rights ?? { suggest: input.canEdit, resolve: input.canEdit };
  const [mode] = useEditMode(modePage, { edit: input.canEdit, suggest: rights.suggest });
  const suggesting = !input.disabled && mode === "suggesting" && rights.suggest;

  const live = useRef({ ...input, suggesting });
  live.current = { ...input, suggesting };

  const changed = (sourceId: string) => {
    live.current.room.broadcast("suggestions-changed", { pageId: sourceId });
    announceSuggestions(sourceId);
  };

  useEffect(
    () =>
      input.room.on("suggestions-changed", () => {
        void loadSuggestions(live.current.sourceId);
      }),
    [input.room],
  );

  const writes = useMemo<SuggestWrites>(
    () => ({
      active: () => live.current.suggesting,
      values: async (rowId, values) => {
        const { sourceId, rowById, titlePropertyId } = live.current;
        const row = rowById(rowId);
        for (const [fieldId, after] of Object.entries(values)) {
          const before =
            row?.values[fieldId] ??
            (fieldId === titlePropertyId && row?.title
              ? [{ type: "text", text: row.title, styles: {} }]
              : null);
          await suggestChange(sourceId, { op: "update", targetId: rowId, fieldId, before, after });
        }
        changed(sourceId);
      },
      create: async (values) => {
        const { sourceId } = live.current;
        await suggestChange(sourceId, { op: "create", key: crypto.randomUUID(), after: values });
        changed(sourceId);
        toast("Suggested a new row. Editors can add it from Suggestions");
      },
    }),
    [toast],
  );

  const value = useMemo<DatabaseSuggestions>(() => {
    const byCell = new Map<string, SuggestionDTO[]>();
    const removing = new Map<string, SuggestionDTO[]>();
    const all = (payload?.suggestions ?? []).filter((s) => s.target === "row");
    for (const s of all) {
      if (!s.targetId) continue;
      if (s.op === "update" && s.fieldId) {
        const key = `${s.targetId}:${s.fieldId}`;
        byCell.set(key, [...(byCell.get(key) ?? []), s]);
      } else if (s.op === "delete")
        removing.set(s.targetId, [...(removing.get(s.targetId) ?? []), s]);
    }
    return {
      byCell,
      removing,
      all,
      canResolve: rights.resolve,
      resolve: async (id, action) => {
        const { sourceId, reloadRows } = live.current;
        const res = await resolveSuggestionOn(sourceId, id, action);
        if (!res.ok) {
          toast(res.message, { tone: "error" });
          return;
        }
        changed(sourceId);
        if (action === "accept") await reloadRows().catch(() => {});
      },
    };
  }, [payload, rights.resolve, toast]);

  return { writes, value: payload ? value : undefined, suggesting, mode };
}

/** Who and when, for a suggestion's row in a popover or the panel. */
function Byline({ s, mine }: { s: SuggestionDTO; mine: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
      <Avatar name={s.author.name} src={s.author.avatarUrl} userId={s.author.id} size={16} />
      <span className="truncate font-medium text-[var(--text-primary)]">
        {mine ? "You" : s.author.name}
      </span>
      <span className="shrink-0" suppressHydrationWarning>
        · {relativeTime(s.updatedAt)}
      </span>
    </span>
  );
}

function Actions({
  s,
  mine,
  canResolve,
  onResolve,
}: {
  s: SuggestionDTO;
  mine: boolean;
  canResolve: boolean;
  onResolve: (id: string, action: "accept" | "reject") => void;
}) {
  return (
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
  );
}

/**
 * A cell with suggestions waiting: a hairline ring and a chip with the suggester's face that
 * opens the old and new values side by side, to accept or reject. While you suggest, your own
 * value shows in the cell itself, washed green.
 */
export function SuggestedCell({
  list,
  property,
  row,
  render,
  children,
}: {
  list: SuggestionDTO[];
  property: PropertyDTO;
  row: RowDTO;
  /** Draws a value read-only the way this cell would. */
  render: (value: unknown) => ReactNode;
  children: ReactNode;
}) {
  const { currentUserId, suggestions, suggesting } = useDatabase();
  const { open, setOpen, trigger, content } = useHoverOpen();
  const mine = list.find((s) => s.author.id === currentUserId);
  const others = list.filter((s) => s !== mine);
  const shownMine = suggesting && !!mine;
  const first = list[0]!;
  return (
    <div
      className={cn(
        "suggest-cell",
        shownMine && "suggest-cell--mine",
        others.length > 0 && "suggest-cell--theirs",
      )}
    >
      <span className="suggest-cell-value">{children}</span>
      {(others.length > 0 || !suggesting) && suggestions ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="suggest-cell-chip"
              {...trigger}
              onMouseDown={(e) => e.stopPropagation()}
              aria-label={`${list.length} suggested ${list.length === 1 ? "change" : "changes"} to ${property.name}`}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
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
              Suggested {property.name}
            </div>
            <div className="mb-1 flex items-center gap-1.5 rounded-[6px] px-1.5 py-1 text-[13px]">
              <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">Now</span>
              <span className="suggest-pop-old min-w-0 truncate">
                {render(list[0]!.before ?? row.values[property.id])}
              </span>
            </div>
            {list.map((s) => (
              <div
                key={s.id}
                className="easel-hover flex flex-col gap-1 rounded-[6px] px-1.5 py-1.5 hover:bg-[var(--bg-hover)]"
              >
                <div className="flex items-center gap-2">
                  <Byline s={s} mine={s.author.id === currentUserId} />
                  <Actions
                    s={s}
                    mine={s.author.id === currentUserId}
                    canResolve={suggestions.canResolve}
                    onResolve={(id, action) => {
                      void suggestions.resolve(id, action);
                      if (list.length === 1) setOpen(false);
                    }}
                  />
                </div>
                <div className="suggest-pop-new min-w-0 px-1.5 py-0.5 text-[13px]">
                  {render(s.after)}
                </div>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

/** The toolbar's Suggestions button and panel: every open suggestion on the database. */
export function SuggestionsPanel({
  render,
}: {
  /** Draws a property's value read-only. */
  render: (property: PropertyDTO, value: unknown) => ReactNode;
}) {
  const { suggestions, database, currentUserId, rowById, openRow } = useDatabase();
  const [open, setOpen] = useState(false);
  if (!suggestions || !suggestions.all.length) return null;
  const props = new Map(database.properties.map((p) => [p.id, p]));
  const title = (id: string | null) => (id ? rowById(id)?.title || "Untitled" : "Untitled");
  const list = suggestions.all;
  const label = (s: SuggestionDTO): ReactNode => {
    if (s.op === "create") {
      const values = (s.after ?? {}) as Record<string, unknown>;
      const name = values[database.titlePropertyId] ?? null;
      return (
        <>
          New row{" "}
          {name ? (
            <span className="suggest-pop-new px-1">
              {render(props.get(database.titlePropertyId)!, name)}
            </span>
          ) : null}
        </>
      );
    }
    if (s.op === "delete")
      return (
        <>
          Remove <span className="suggest-pop-old">{title(s.targetId)}</span>
        </>
      );
    const property = s.fieldId ? props.get(s.fieldId) : undefined;
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        <button
          type="button"
          className="truncate font-medium hover:underline"
          onClick={() => s.targetId && openRow(s.targetId)}
        >
          {title(s.targetId)}
        </button>
        <span className="text-[var(--text-tertiary)]">· {property?.name ?? "A property"}</span>
        {property ? (
          <>
            <span className="suggest-pop-old max-w-[120px] truncate">
              {render(property, s.before)}
            </span>
            <span className="text-[var(--text-tertiary)]">→</span>
            <span className="suggest-pop-new max-w-[140px] truncate px-1">
              {render(property, s.after)}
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
            <div
              key={s.id}
              className="easel-hover flex flex-col gap-1 rounded-[6px] px-1.5 py-1.5 hover:bg-[var(--bg-hover)]"
            >
              <div className="flex items-center gap-2">
                <Byline s={s} mine={s.author.id === currentUserId} />
                <Actions
                  s={s}
                  mine={s.author.id === currentUserId}
                  canResolve={suggestions.canResolve}
                  onResolve={(id, action) => void suggestions.resolve(id, action)}
                />
              </div>
              <div className="min-w-0 text-[13px]">{label(s)}</div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
