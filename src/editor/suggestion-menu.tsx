"use client";

import { cn } from "@/lib/cn";
import { Avatar } from "@/ui/avatar";
import { PageIcon } from "@/ui/page-icon";
import type { SuggestionMenuProps } from "@blocknote/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { SlashItem } from "./slash-menu";

export type MentionItem = {
  title: string;
  onItemClick: () => void;
  kind: "user" | "page";
  userId?: string;
  avatarUrl?: string | null;
  icon_json?: string | null;
  subtitle?: string;
};

function useScrollIntoView(selectedIndex: number | undefined) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (selectedIndex === undefined) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);
  return listRef;
}

export function SlashMenu({
  items: rawItems,
  loadingState,
  selectedIndex,
  onItemClick,
}: SuggestionMenuProps<SlashItem>) {
  const items = rawItems;
  const listRef = useScrollIntoView(selectedIndex);
  const groups: { group: string; items: { item: SlashItem; index: number }[] }[] = [];
  items.forEach((item, index) => {
    const group = item.group ?? "Blocks";
    const last = groups[groups.length - 1];
    if (last?.group === group) last.items.push({ item, index });
    else groups.push({ group, items: [{ item, index }] });
  });

  return (
    <div className="easel-suggestion-menu w-[336px] overflow-hidden rounded-[10px] bg-[var(--bg-primary)] easel-popper">
      <div
        ref={listRef}
        className="easel-scroll max-h-[min(380px,var(--radix-popper-available-height,380px))] overflow-y-auto py-1.5"
        role="listbox"
      >
        {!items.length ? (
          <div className="px-3 py-3 text-[14px] text-[var(--text-tertiary)]">
            {loadingState === "loading-initial" ? "Loading…" : "No results"}
          </div>
        ) : null}
        {groups.map((group) => (
          <div key={group.group} className="pb-0.5">
            <div className="px-3 pb-1 pt-1.5 text-[11px] font-medium tracking-wide text-[var(--text-tertiary)]">
              {group.group}
            </div>
            {group.items.map(({ item, index }) => (
              <button
                key={`${group.group}:${item.title}`}
                type="button"
                role="option"
                data-index={index}
                aria-selected={index === selectedIndex}
                className={cn(
                  "mx-1.5 flex h-[30px] w-[calc(100%-12px)] cursor-pointer items-center gap-2.5 rounded-[6px] px-1.5 text-left text-[14px] text-[var(--text-primary)]",
                  index === selectedIndex && "bg-[var(--bg-hover)]",
                )}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onItemClick?.(item)}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                {item.badge ? (
                  <span className="shrink-0 font-mono text-[12px] text-[var(--text-quaternary)]">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex h-[34px] items-center justify-between border-t border-[var(--border)] px-3 text-[12px] text-[var(--text-secondary)]">
        <span className="font-medium">Close menu</span>
        <span className="text-[var(--text-quaternary)]">esc</span>
      </div>
    </div>
  );
}

export function MentionMenu({
  items: rawItems,
  loadingState,
  selectedIndex,
  onItemClick,
}: SuggestionMenuProps<MentionItem>) {
  const items = rawItems;
  const listRef = useScrollIntoView(selectedIndex);
  return (
    <div className="easel-suggestion-menu w-[280px] overflow-hidden rounded-[10px] bg-[var(--bg-primary)] easel-popper">
      <div
        ref={listRef}
        className="easel-scroll max-h-[300px] overflow-y-auto py-1.5"
        role="listbox"
      >
        {!items.length ? (
          <div className="px-3 py-3 text-[14px] text-[var(--text-tertiary)]">
            {loadingState === "loading-initial" ? "Loading…" : "No results"}
          </div>
        ) : null}
        {items.map((item, index) => (
          <button
            key={`${item.kind}:${item.title}:${index}`}
            type="button"
            role="option"
            data-index={index}
            aria-selected={index === selectedIndex}
            className={cn(
              "mx-1.5 flex h-[32px] w-[calc(100%-12px)] cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-left text-[14px]",
              index === selectedIndex && "bg-[var(--bg-hover)]",
            )}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onItemClick?.(item)}
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
              {item.kind === "user" ? (
                <Avatar name={item.title} src={item.avatarUrl} userId={item.userId} size={20} />
              ) : (
                <PageIcon icon={item.icon_json ? JSON.parse(item.icon_json) : null} size={16} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.title || "Untitled"}</span>
            {item.subtitle ? (
              <span className="shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                {item.subtitle}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function useSuggestionMenuEscape(onEscape: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onEscape]);
}
