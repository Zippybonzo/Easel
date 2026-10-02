"use client";

import { cn } from "@/lib/cn";
import { Search, X } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { useRef, useState } from "react";
import type { DatabaseStore } from "../store";

export function DatabaseSearch({ store, iconClass }: { store: DatabaseStore; iconClass: string }) {
  const query = store.localState.search ?? "";
  const [open, setOpen] = useState(() => !!query);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const expanded = open || !!query;

  const setQuery = (search: string) => store.setLocalState((s) => ({ ...s, search }));
  const focus = () => requestAnimationFrame(() => inputRef.current?.focus());

  return (
    <div
      role="search"
      className={cn(
        "flex h-7 shrink-0 items-center overflow-hidden rounded-[8px] transition-[width,background-color] duration-[var(--dur-panel)] ease-[var(--ease-out)]",
        expanded ? "w-[200px] bg-[var(--bg-hover)] max-sm:w-[150px]" : "w-7",
      )}
    >
      <Tooltip label="Search" disabled={expanded}>
        <button
          type="button"
          aria-label={expanded ? "Focus search" : "Search"}
          className={cn(iconClass, expanded && "hover:bg-transparent")}
          onClick={() => {
            setOpen(true);
            focus();
          }}
        >
          <Search size={16} />
        </button>
      </Tooltip>
      <input
        ref={inputRef}
        data-bare
        aria-label="Search this database"
        aria-hidden={!expanded}
        tabIndex={expanded ? 0 : -1}
        value={query}
        placeholder="Type to search…"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          setQuery("");
          setOpen(false);
          e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (!e.target.value) setOpen(false);
        }}
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent pr-1 text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] transition-opacity duration-[var(--dur-panel)]",
          expanded ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      {query ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            focus();
          }}
          className="easel-hover mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        >
          <X size={12} />
        </button>
      ) : null}
    </div>
  );
}
