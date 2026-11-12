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
  onName,
  onIcon,
  onDone,
}: {
  view: ViewDTO;
  onName: (name: string) => void;
  onIcon: (icon: string | null) => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(view.name);
  const [picking, setPicking] = useState(false);
  const committed = useRef(false);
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
      onInteractOutside={commit}
      onEscapeKeyDown={() => {
        committed.current = true;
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
    </PopoverContent>
  );
}
