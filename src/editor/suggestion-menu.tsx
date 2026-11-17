"use client";

import { cn } from "@/lib/cn";
import { AgentAvatar, EaselAgentFace } from "@/ui/ai";
import { Avatar } from "@/ui/avatar";
import { AlarmClock, CalendarDays, Plus } from "@/ui/icons";
import { markOnboardingStep } from "@/ui/onboarding/use-onboarding";
import { PageIcon } from "@/ui/page-icon";
import { type SuggestionMenuProps, useBlockNoteEditor } from "@blocknote/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EmojiItem } from "./emoji-items";
import type { SlashItem } from "./slash-menu";

export type MentionItem = {
  title: string;
  onItemClick: () => void;
  kind: "user" | "page" | "date" | "reminder" | "new-page" | "agent";
  group?: string;
  userId?: string;
  avatarUrl?: string | null;
  /** Agent rows: "easel" for Easel Agent, else a custom agent's id, and its avatar. */
  agentId?: string;
  agentIcon?: string | null;
  pageIcon?: any;
  pageKind?: "page" | "database";
  subtitle?: string;
  /** Guidance, not a choice: shown as a line of text that does nothing, and keeps the menu open. */
  hint?: boolean;
};

function MentionIcon({ item }: { item: MentionItem }) {
  if (item.kind === "agent")
    return item.agentId === "easel" ? (
      <EaselAgentFace size={20} className="text-[var(--text-secondary)]" />
    ) : (
      <AgentAvatar icon={item.agentIcon} seed={item.agentId ?? item.title} size={20} />
    );
  if (item.kind === "user")
    return <Avatar name={item.title} src={item.avatarUrl} userId={item.userId} size={20} />;
  if (item.kind === "date")
    return <CalendarDays size={16} className="text-[var(--text-secondary)]" />;
  if (item.kind === "reminder")
    return <AlarmClock size={16} className="text-[var(--text-secondary)]" />;
  if (item.kind === "new-page") return <Plus size={16} className="text-[var(--text-secondary)]" />;
  return <PageIcon icon={item.pageIcon ?? null} size={16} kind={item.pageKind ?? "page"} />;
}

/**
 * The highlighted row of a suggestion menu, moved by the pointer and the arrow keys alike.
 *
 * BlockNote keeps the highlighted index to itself and only moves it on arrow keys, so pointing
 * at a row lit nothing up, and pressing Down afterwards carried on from wherever the keyboard
 * last was. The menu now owns the index: hovering a row highlights it, the arrows continue
 * from there, and Enter picks it. The keys are caught on the window during capture, before
 * BlockNote's own listener on the editor sees them.
 */
function useMenuNavigation<T>(items: T[], onItemClick: ((item: T) => void) | undefined) {
  const editor = useBlockNoteEditor<any, any, any>();
  const [active, setActive] = useState(0);

  // New results (the query changed) start from the top, as BlockNote's did. BlockNote fetches
  // a fresh array whenever the editor re-renders, so compare what is in the list, not the array.
  const signature = items
    .map((item: any) => item?.key ?? item?.id ?? `${item?.kind ?? ""}:${item?.title ?? ""}`)
    .join("\u0000");
  const [seen, setSeen] = useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setActive(0);
  }

  const latest = useRef({ items, active, onItemClick });
  latest.current = { items, active, onItemClick };
  // Whether the keyboard moved the highlight last. Only then is the row scrolled into view: a
  // row the pointer lit is already where the person is looking, and scrolling it would slide
  // the list out from under the pointer.
  const keyed = useRef(true);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = editor?.domElement;
      if (!root || !(event.target instanceof Node) || !root.contains(event.target)) return;
      keyed.current = true;
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const { items: list, active: index, onItemClick: pick } = latest.current;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Enter") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!list.length) return;
      if (event.key === "Enter") {
        const item = list[Math.min(index, list.length - 1)];
        if (item !== undefined) pick?.(item);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index + step + list.length) % list.length);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor]);

  // Only a real pointer move selects a row. When the arrows scroll the list under a resting
  // pointer, the browser reports the pointer entering the row now beneath it; that must not
  // take the highlight back from the keyboard.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const hover = (index: number) => ({
    onMouseMove: (event: React.MouseEvent) => {
      const last = pointer.current;
      pointer.current = { x: event.clientX, y: event.clientY };
      if (last && last.x === event.clientX && last.y === event.clientY) return;
      keyed.current = false;
      if (index !== latest.current.active) setActive(index);
    },
  });

  return { active: items.length ? Math.min(active, items.length - 1) : undefined, hover, keyed };
}

/**
 * A suggestion row. The highlight lands on the new row at once and eases off the old one, so
 * holding an arrow key reads as one light moving rather than rows blinking. Scrolled into view,
 * a row keeps the list's 4px inset clear around it, and the first row of a group brings its
 * group's label along.
 */
const rowClass = (selected: boolean, firstInGroup = false) =>
  cn(
    "flex min-h-[28px] w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[14px] transition-colors aria-selected:duration-0",
    firstInGroup ? "scroll-mt-[30px] scroll-mb-1" : "scroll-my-1",
    selected && "bg-[var(--bg-hover)]",
  );

function useScrollIntoView(selectedIndex: number | undefined, keyed: React.RefObject<boolean>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (selectedIndex === undefined || !keyed.current) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, keyed]);
  return listRef;
}

function SlashPreview({
  item,
  listRef,
  selectedIndex,
}: {
  item: SlashItem | undefined;
  listRef: React.RefObject<HTMLDivElement | null>;
  selectedIndex: number | undefined;
}) {
  const [place, setPlace] = useState<{ top: number; side: "left" | "right" } | null>(null);
  const [scrolled, setScrolled] = useState(0);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onScroll = () => setScrolled((n) => n + 1);
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, [listRef]);
  useLayoutEffect(() => {
    void scrolled;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
    if (!list || !row) return setPlace(null);
    const menu = list.parentElement!.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom <= view.top || rowRect.top >= view.bottom) return setPlace(null);
    // Beside the menu, on whichever side has room; on a phone neither does, and it stays away
    // rather than hang half off the screen.
    const side = menu.right + 236 <= window.innerWidth ? "right" : menu.left >= 236 ? "left" : null;
    if (!side) return setPlace(null);
    setPlace({ top: Math.max(0, Math.min(rowRect.top - menu.top - 6, menu.height - 72)), side });
  }, [listRef, selectedIndex, item, scrolled]);
  if (!item?.subtext || !place) return null;
  return (
    <div
      className="easel-slash-preview"
      data-side={place.side}
      style={{ transform: `translateY(${place.top}px)` }}
      aria-hidden
    >
      <div className="font-medium text-[var(--text-primary)]">{item.title}</div>
      <div className="mt-0.5 text-[var(--text-secondary)]">{item.subtext}</div>
      {item.badge ? (
        <div className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          Type <span className="easel-kbd">{item.badge}</span>
          {item.badge.length <= 4 && !/[@:[]/.test(item.badge) ? " and a space" : ""}
        </div>
      ) : null}
    </div>
  );
}

export function SlashMenu({ items, loadingState, onItemClick }: SuggestionMenuProps<SlashItem>) {
  useEffect(() => markOnboardingStep("slash"), []);
  const { active: selectedIndex, hover, keyed } = useMenuNavigation(items, onItemClick);
  const listRef = useScrollIntoView(selectedIndex, keyed);
  const groups: { group: string; items: { item: SlashItem; index: number }[] }[] = [];
  items.forEach((item, index) => {
    const group = item.group ?? "Blocks";
    const last = groups[groups.length - 1];
    if (last?.group === group) last.items.push({ item, index });
    else groups.push({ group, items: [{ item, index }] });
  });

  return (
    <div className="relative">
      <SlashPreview
        item={selectedIndex === undefined ? undefined : items[selectedIndex]}
        listRef={listRef}
        selectedIndex={selectedIndex}
      />
      <div className="easel-suggestion-menu w-[324px] overflow-hidden rounded-[8px] bg-[var(--bg-primary)] easel-popper">
        <div
          ref={listRef}
          className="easel-scroll max-h-[min(380px,var(--radix-popper-available-height,380px))] overflow-y-auto p-1"
          role="listbox"
          aria-label="Blocks"
        >
          {!items.length ? (
            <div className="flex min-h-[28px] items-center px-2 text-[14px] text-[var(--text-tertiary)]">
              {loadingState === "loading-initial" ? "Loading…" : "No results"}
            </div>
          ) : null}
          {groups.map((group) => (
            <div key={group.group} role="group" aria-label={group.group}>
              <div
                className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]"
                aria-hidden
              >
                {group.group}
              </div>
              {group.items.map(({ item, index }) => (
                <button
                  key={`${group.group}:${item.key ?? item.title}`}
                  type="button"
                  role="option"
                  data-index={index}
                  data-key={item.key}
                  aria-selected={index === selectedIndex}
                  title={item.subtext}
                  className={cn(
                    rowClass(index === selectedIndex, index === group.items[0]?.index),
                    "text-[var(--text-primary)]",
                  )}
                  onMouseDown={(e) => e.preventDefault()}
                  {...hover(index)}
                  onClick={() => onItemClick?.(item)}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  {item.badge ? (
                    <span className="ml-3 shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div
          className="flex h-8 items-center justify-between border-t border-[var(--border)] px-3 text-[12px] text-[var(--text-tertiary)] [@media(pointer:coarse)]:hidden"
          aria-hidden
        >
          <span>Close menu</span>
          <span className="easel-kbd">esc</span>
        </div>
      </div>
    </div>
  );
}

export function EmojiMenu({ items, loadingState, onItemClick }: SuggestionMenuProps<EmojiItem>) {
  const { active: selectedIndex, hover, keyed } = useMenuNavigation(items, onItemClick);
  const listRef = useScrollIntoView(selectedIndex, keyed);
  if (!items.length && loadingState !== "loading-initial") return null;
  return (
    <div className="easel-suggestion-menu w-[260px] overflow-hidden rounded-[8px] bg-[var(--bg-primary)] easel-popper">
      <div
        className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)] mx-1 mt-1"
        aria-hidden
      >
        Emoji
      </div>
      <div
        ref={listRef}
        className="easel-scroll max-h-[264px] overflow-y-auto px-1 pb-1"
        role="listbox"
        aria-label="Emoji"
      >
        {!items.length ? (
          <div className="flex min-h-[28px] items-center px-2 text-[14px] text-[var(--text-tertiary)]">
            Loading…
          </div>
        ) : null}
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            data-index={index}
            aria-selected={index === selectedIndex}
            className={rowClass(index === selectedIndex)}
            onMouseDown={(e) => e.preventDefault()}
            {...hover(index)}
            onClick={() => onItemClick?.(item)}
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[18px] leading-none text-[var(--emoji-ink)]">
              {item.native}
            </span>
            <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
              :{item.name}:
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MentionMenu({
  items,
  loadingState,
  onItemClick,
}: SuggestionMenuProps<MentionItem>) {
  const { active: selectedIndex, hover, keyed } = useMenuNavigation(items, onItemClick);
  const listRef = useScrollIntoView(selectedIndex, keyed);
  return (
    <div className="easel-suggestion-menu w-[320px] overflow-hidden rounded-[8px] bg-[var(--bg-primary)] easel-popper">
      <div ref={listRef} className="easel-scroll max-h-[300px] overflow-y-auto p-1" role="listbox">
        {!items.length ? (
          <div className="flex min-h-[28px] items-center px-2 text-[14px] text-[var(--text-tertiary)]">
            {loadingState === "loading-initial" ? "Loading…" : "No results"}
          </div>
        ) : null}
        {items.map((item, index) =>
          item.hint ? (
            <div
              key={`hint:${item.title}`}
              data-index={index}
              className="flex min-h-[28px] items-center px-2 text-[13px] text-[var(--text-secondary)]"
            >
              {item.title}
            </div>
          ) : (
            <div key={`${item.kind}:${item.title}:${index}`}>
              {item.group && item.group !== items[index - 1]?.group ? (
                <div
                  className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]"
                  aria-hidden
                >
                  {item.group}
                </div>
              ) : null}
              <button
                type="button"
                role="option"
                data-index={index}
                aria-selected={index === selectedIndex}
                className={cn(
                  rowClass(
                    index === selectedIndex,
                    !!item.group && item.group !== items[index - 1]?.group,
                  ),
                  "text-[var(--text-primary)]",
                )}
                onMouseDown={(e) => e.preventDefault()}
                {...hover(index)}
                onClick={() => onItemClick?.(item)}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                  <MentionIcon item={item} />
                </span>
                <span className="min-w-0 flex-1 truncate">{item.title || "Untitled"}</span>
                {item.subtitle ? (
                  <span className="ml-2 max-w-[50%] shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                    {item.subtitle}
                  </span>
                ) : null}
              </button>
            </div>
          ),
        )}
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
