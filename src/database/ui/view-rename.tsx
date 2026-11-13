"use client";

import { IconPicker } from "@/ui/emoji-picker";
import { Input } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { useRef, useState } from "react";
import type { ViewDTO } from "../types";
import { ViewIcon, viewIconString, viewIconValue } from "./view-icon";

export function ViewRenameContent({
  view,
  note,
  onAdjust,
  onName,
  onIcon,
  onDone,
  onReturnFocus,
}: {
  view: ViewDTO;
  /** What a new view picked for itself ("Grouped by Status"), with a way to change it. */
  note?: string | null;
  onAdjust?: () => void;
  onName: (name: string) => void;
  onIcon: (icon: string | null) => void;
  onDone: () => void;
  /** Where focus goes when the popover closes by keyboard (Enter or Escape). */
  onReturnFocus?: () => void;
}) {
  const [name, setName] = useState(view.name);
  const [picking, setPicking] = useState(false);
  const committed = useRef(false);
  const outside = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const commit = () => {
    if (committed.current) return;
    committed.current = true;
    const next = name.trim();
    if (next && next !== view.name) onName(next);
  };

  return (
    <PopoverContent
      align="start"
      sideOffset={6}
      className="w-[296px] p-1.5"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }}
      onInteractOutside={() => {
        outside.current = true;
        commit();
      }}
      onEscapeKeyDown={() => {
        committed.current = true;
      }}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (!outside.current) onReturnFocus?.();
      }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5">
        <Popover open={picking} onOpenChange={setPicking}>
          <Tooltip label="Change icon" disabled={picking}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Change icon"
                className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                <ViewIcon view={view} size={16} />
              </button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent align="start" className="w-auto p-0">
            <IconPicker
              value={viewIconValue(view.icon)}
              allowedTabs={["Icons", "Emoji"]}
              onChange={(icon) => {
                onIcon(viewIconString(icon));
                setPicking(false);
                requestAnimationFrame(() => inputRef.current?.focus());
              }}
              onRemove={
                view.icon
                  ? () => {
                      onIcon(null);
                      setPicking(false);
                      requestAnimationFrame(() => inputRef.current?.focus());
                    }
                  : undefined
              }
            />
          </PopoverContent>
        </Popover>
        <Input
          ref={inputRef}
          aria-label="View name"
          placeholder="View name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
              onDone();
            }
          }}
          className="h-8"
        />
      </div>
      {note ? (
        <p className="flex items-center gap-1 px-0.5 pt-1.5 text-[12px] leading-[16px] text-[var(--text-secondary)]">
          <span className="min-w-0 truncate">{note}</span>
          {onAdjust ? (
            <button
              type="button"
              onClick={() => {
                commit();
                // Focus moves on to the settings panel, not back to the tab.
                outside.current = true;
                onAdjust();
              }}
              className="easel-hover shrink-0 rounded-[4px] px-1 font-medium text-[var(--text-secondary)] underline decoration-[var(--text-quaternary)] underline-offset-2 hover:text-[var(--text-primary)]"
            >
              Change
            </button>
          ) : null}
        </p>
      ) : null}
    </PopoverContent>
  );
}
