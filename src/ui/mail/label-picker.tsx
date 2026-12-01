"use client";

import { cn } from "@/lib/cn";
import type { LabelDTO, ThreadRow } from "@/lib/mail/types";
import { Check, Minus, Plus } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { LabelChip } from "./bits";

/**
 * Add or remove labels on one or many threads: a multi-select, like a database's select
 * property. A label some of the threads have shows a dash. Typing a name that does not exist
 * offers to create it, so labelling never needs a trip to a settings page.
 */
export function LabelPicker({
  labels,
  threads,
  onToggle,
  onCreate,
  children,
  align = "start",
  open,
  onOpenChange,
}: {
  labels: LabelDTO[];
  threads: ThreadRow[];
  onToggle: (labelId: string, add: boolean) => void;
  /** Resolves to the new label, which is then added to the threads. */
  onCreate: (name: string) => Promise<LabelDTO | null>;
  children: ReactNode;
  align?: "start" | "center" | "end";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const [creating, setCreating] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? labels.filter((l) => l.name.toLowerCase().includes(needle)) : labels;
  }, [labels, q]);
  const exact = labels.some((l) => l.name.toLowerCase() === q.trim().toLowerCase());
  const canCreate = q.trim().length > 0 && !exact;
  const rowCount = matches.length + (canCreate ? 1 : 0);

  const stateOf = (id: string): "all" | "some" | "none" => {
    const n = threads.filter((t) => t.labelIds.includes(id)).length;
    return n === 0 ? "none" : n === threads.length ? "all" : "some";
  };

  const create = async () => {
    const name = q.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const made = await onCreate(name);
      if (made) onToggle(made.id, true);
      setQ("");
    } finally {
      setCreating(false);
    }
  };

  const choose = (index: number) => {
    const label = matches[index];
    if (label) onToggle(label.id, stateOf(label.id) !== "all");
    else if (canCreate) void create();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        onOpenChange?.(next);
        if (!next) {
          setQ("");
          setCursor(0);
        }
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align={align}
        className="w-[260px] p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[var(--border)] p-2">
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(rowCount - 1, c + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(cursor);
              }
            }}
            placeholder="Find or create a label…"
            aria-label="Find or create a label"
            className="h-7 w-full bg-transparent px-1 text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div className="max-h-[260px] overflow-y-auto p-1">
          {matches.map((label, i) => {
            const state = stateOf(label.id);
            return (
              <button
                key={label.id}
                type="button"
                onMouseEnter={() => setCursor(i)}
                onClick={() => onToggle(label.id, state !== "all")}
                className={cn(
                  "flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px]",
                  cursor === i && "bg-[var(--bg-hover)]",
                )}
              >
                <span
                  className={cn(
                    "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
                    state === "none"
                      ? "border-[var(--border-strong)]"
                      : "border-transparent bg-[var(--accent-fill)] text-white",
                  )}
                >
                  {state === "all" ? (
                    <Check size={11} />
                  ) : state === "some" ? (
                    <Minus size={11} />
                  ) : null}
                </span>
                <LabelChip label={label} auto={label.auto} className="max-w-[170px]" />
              </button>
            );
          })}
          {canCreate ? (
            <button
              type="button"
              onMouseEnter={() => setCursor(matches.length)}
              onClick={() => void create()}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-secondary)]",
                cursor === matches.length && "bg-[var(--bg-hover)]",
              )}
            >
              <Plus size={14} />
              <span className="truncate">
                Create{" "}
                <strong className="font-medium text-[var(--text-primary)]">{q.trim()}</strong>
              </span>
            </button>
          ) : null}
          {!matches.length && !canCreate ? (
            <p className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
              No labels yet. Type a name to make one.
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
