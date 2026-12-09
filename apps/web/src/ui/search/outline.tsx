"use client";

import { cn } from "@/lib/cn";
import type { PreviewHeading } from "@/server/db/queries/preview";
import { ChevronRight, X } from "@/ui/icons";
import { useState } from "react";
import { Tooltip } from "../tooltip";

/** The headings of the previewed page. Arrow keys move through it, Enter opens the page there. */
export function PreviewOutline({
  items,
  selectedId,
  selectedLabel,
  onSelect,
  onClear,
}: {
  items: PreviewHeading[];
  selectedId: string | null;
  /** Shown while a block that is not a heading is the jump target. */
  selectedLabel: string | null;
  onSelect: (id: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(true);
  const showList = items.length >= 2;
  if (!showList && !selectedId) return null;
  const minLevel = Math.min(...items.map((h) => h.level));
  const tabbable = items.some((h) => h.id === selectedId) ? selectedId : items[0]?.id;
  const label =
    (selectedId ? items.find((h) => h.id === selectedId)?.text : null) ??
    selectedLabel ??
    "selected block";

  return (
    <div className="shrink-0 border-b border-[var(--border)] px-2 py-1.5">
      <div className="flex min-h-6 items-center gap-1 px-1">
        {showList ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls="quick-find-outline"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen((v) => !v)}
            className="easel-hover -ml-1 flex h-6 items-center gap-0.5 rounded-[6px] pl-0.5 pr-1.5 text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          >
            <ChevronRight size={14} aria-hidden className="easel-chevron" data-open={open} />
            Outline
          </button>
        ) : null}
        {selectedId ? (
          <span className="ml-auto flex h-6 min-w-0 items-center gap-0.5 rounded-full bg-[var(--accent-bg)] pl-2 pr-0.5 text-[12px] text-[var(--accent-text)]">
            <span className="min-w-0 truncate">Opens at “{label}”</span>
            <Tooltip label="Open from the top">
              <button
                type="button"
                aria-label="Open the page from the top instead"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClear}
                className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
              >
                <X size={14} aria-hidden />
              </button>
            </Tooltip>
          </span>
        ) : null}
      </div>
      {showList && open ? (
        <nav aria-label="Page outline" data-preview-outline>
          <ul
            id="quick-find-outline"
            className="easel-scroll mt-0.5 flex max-h-[96px] flex-col overflow-y-auto"
          >
            {items.map((h) => {
              const selected = h.id === selectedId;
              return (
                <li key={h.id}>
                  <button
                    type="button"
                    data-outline-id={h.id}
                    tabIndex={h.id === tabbable ? 0 : -1}
                    aria-current={selected ? "location" : undefined}
                    title={h.text}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onSelect(h.id)}
                    style={{ paddingLeft: 8 + (h.level - minLevel) * 12 }}
                    className={cn(
                      "easel-hover block w-full truncate rounded-[6px] py-[3px] pr-2 text-left text-[12px] leading-[18px] hover:bg-[var(--bg-hover)]",
                      h.level === minLevel
                        ? "font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]",
                      selected &&
                        "bg-[var(--accent-bg)] text-[var(--accent)] hover:bg-[var(--accent-bg)]",
                    )}
                  >
                    {h.text}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
