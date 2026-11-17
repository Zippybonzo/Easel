"use client";

import { useScrollEdges } from "@/database/ui/use-scroll-edges";
import { cn } from "@/lib/cn";
import { alt } from "@/lib/keyboard";
import type { SearchCounts } from "@/server/search";
import {
  ArrowDownUp,
  Calendar,
  Check,
  ChevronDown,
  LayoutGrid,
  Lock,
  PenLine,
  Share2,
  Star,
  Type,
  User,
  X,
} from "@/ui/icons";
import { useRef, useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { Input } from "../inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "../menu";
import { PageIcon } from "../page-icon";
import { Popover, PopoverAnchor, PopoverContent } from "../popover";
import { filterLabel } from "./query-syntax";
import {
  EDITED_LABELS,
  type FilterKey,
  SORT_LABELS,
  type SearchFilters,
  type SearchSort,
  type SearchType,
  TYPE_LABELS,
  activeFilterCount,
  clearFilter,
  isFilterSet,
  withoutFilters,
} from "./search-params";

export type FilterPerson = { id: string; name: string; avatarUrl?: string | null };

export type FilterBarContext = {
  me: string | null;
  people: readonly FilterPerson[];
  teamspaces: readonly { id: string; name: string }[];
  /** The page quick find opened on, offered as "Inside <page>". */
  currentPage: { id: string; title: string } | null;
  /** A title for a `within` page that isn't the current one (e.g. from the address). */
  pageTitle?: (id: string) => string | undefined;
};

export const TYPE_ORDER: SearchType[] = ["", "page", "row", "database", "base"];

/** Menus opened from inside quick find sit above its dialog. */
export const LAYER = "z-[80]";

export const pillBase =
  "easel-hover flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] leading-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-0";
export const pillIdle =
  "border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]";
export const pillOn =
  "border-transparent bg-[var(--accent-bg)] text-[var(--accent-text)] hover:brightness-[0.97]";

function formatCount(n: number, capped: boolean) {
  return capped && n >= 100 ? "99+" : String(n);
}

/**
 * Quick find's and the search screen's filters: a row of type scopes with counts and the sort,
 * and a row of one-click filters. A set filter shows its value in place and comes off with its
 * ×; "Clear" takes them all off. Arrow keys move along a row; the parent decides where focus
 * goes from here.
 */
export function FilterBar({
  filters,
  onChange,
  context,
  counts,
  onEscape,
  focusAfter,
  className,
  rowClassName,
  wrap = false,
}: {
  filters: SearchFilters;
  /** `changed` names the filter that was set or cleared (null for "Clear"). */
  onChange: (next: SearchFilters, changed: FilterKey | "sort" | null) => void;
  context: FilterBarContext;
  counts?: SearchCounts | null;
  /** Escape or ↑ inside the bar: usually focus back to the search field. */
  onEscape?: () => void;
  /** Where focus goes after a menu closes or a pill is clicked (quick find: its search field). */
  focusAfter?: () => void;
  className?: string;
  rowClassName?: string;
  /** Lets the filter pills wrap onto a second line on wider screens (the full search page). */
  wrap?: boolean;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  // On a phone both rows scroll sideways; the edge with more past it fades, as on a wide board.
  const typesRow = useRef<HTMLDivElement | null>(null);
  const filtersRow = useRef<HTMLDivElement | null>(null);
  useScrollEdges(typesRow, [counts]);
  useScrollEdges(filtersRow, [filters]);
  const set = (key: FilterKey | "sort", patch: Partial<SearchFilters>) =>
    onChange({ ...filters, ...patch }, key);
  const clear = (key: FilterKey) => onChange(clearFilter(filters, key), key);
  const names = {
    me: context.me,
    teamspace: (id: string) => context.teamspaces.find((t) => t.id === id)?.name,
    person: (id: string) => context.people.find((p) => p.id === id)?.name,
    page: (id: string) =>
      context.currentPage?.id === id ? context.currentPage.title : context.pageTitle?.(id),
  };
  const me = context.people.find((p) => p.id === context.me);
  const others = context.people.filter((p) => p.id !== context.me);
  const activeCount = activeFilterCount(filters);
  // Choosing "Custom range…" hands focus to its popover, not back to the search field.
  const toPopover = useRef(false);
  const closeFocus = (event: Event) => {
    if (toPopover.current) {
      toPopover.current = false;
      event.preventDefault();
      return;
    }
    if (!focusAfter) return;
    event.preventDefault();
    focusAfter();
  };
  // A click keeps the caret where it was (keyboard use moves focus as usual).
  const keepFocus = focusAfter ? (e: React.MouseEvent) => e.preventDefault() : undefined;

  // ←/→ walk the buttons of a row (one tab stop each), ↑ or Escape hands focus back.
  const onRowKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const row = e.currentTarget;
    const buttons = [
      ...row.querySelectorAll<HTMLElement>("button:not([disabled]), [role='tab']"),
    ].filter((el, i, list) => list.indexOf(el) === i);
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (at === -1) return;
      e.preventDefault();
      const next =
        buttons[(at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
      next?.focus();
      next?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if ((e.key === "Escape" || e.key === "ArrowUp") && onEscape) {
      e.preventDefault();
      e.stopPropagation();
      onEscape();
    }
  };

  const personItems = (field: "createdBy" | "editedBy") => (
    <>
      {me ? (
        <MenuItem
          icon={<Avatar name={me.name} src={me.avatarUrl ?? null} userId={me.id} size={18} />}
          onSelect={() => set(field, { [field]: me.id })}
        >
          Me
        </MenuItem>
      ) : null}
      {me && others.length ? <MenuSeparator /> : null}
      {others.map((person) => (
        <MenuItem
          key={person.id}
          icon={
            <Avatar
              name={person.name}
              src={person.avatarUrl ?? null}
              userId={person.id}
              size={18}
            />
          }
          onSelect={() => set(field, { [field]: person.id })}
        >
          {person.name}
        </MenuItem>
      ))}
      {!context.people.length ? <MenuItem disabled>No members found</MenuItem> : null}
    </>
  );

  const whereLabel = filterLabel(filters, "where", names);
  const editedLabel = filterLabel(filters, "edited", names);

  return (
    <div className={cn("flex flex-col", className)}>
      <div
        className={cn("flex items-center gap-2", rowClassName)}
        onKeyDown={onRowKeyDown}
        data-filter-row="types"
      >
        <div
          ref={typesRow}
          role="tablist"
          aria-label="Type"
          className="easel-edge-fade flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
        >
          {TYPE_ORDER.map((type, i) => {
            const selected = filters.type === type;
            const count = counts ? (type ? counts[type] : counts.all) : null;
            return (
              <button
                key={type || "all"}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                aria-keyshortcuts={`Alt+${i + 1}`}
                title={`${type ? TYPE_LABELS[type] : "Everything"} (${alt()}${i + 1})`}
                onMouseDown={keepFocus}
                onClick={() => set("type", { type })}
                className={cn(
                  "easel-hover relative flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                  selected
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                )}
              >
                {type ? TYPE_LABELS[type] : "All"}
                {count !== null ? (
                  <span
                    className={cn(
                      "min-w-[1ch] text-[12px] tabular-nums",
                      selected ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
                      count === 0 && "opacity-60",
                    )}
                  >
                    {formatCount(count, !!counts?.capped)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`Sort: ${SORT_LABELS[filters.sort]}`}
              className="easel-hover flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] data-[state=open]:bg-[var(--bg-hover)]"
            >
              <ArrowDownUp size={13} aria-hidden />
              <span className="hidden sm:inline">{SORT_LABELS[filters.sort]}</span>
              <ChevronDown size={12} aria-hidden className="text-[var(--text-tertiary)]" />
            </button>
          </MenuTrigger>
          <MenuContent align="end" onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[200px]")}>
            <MenuLabel>Sort by</MenuLabel>
            {(Object.keys(SORT_LABELS) as SearchSort[]).map((sort) => (
              <MenuItem
                key={sort}
                icon={filters.sort === sort ? <Check size={14} /> : <span />}
                onSelect={() => set("sort", { sort })}
              >
                {SORT_LABELS[sort]}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      </div>

      <div
        ref={filtersRow}
        className={cn(
          "easel-edge-fade flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]",
          wrap && "sm:flex-wrap sm:overflow-visible",
          rowClassName,
        )}
        onKeyDown={onRowKeyDown}
        data-filter-row="filters"
        role="toolbar"
        aria-label="Filters"
      >
        {/* Where */}
        <Menu>
          {isFilterSet(filters, "where") ? (
            <ActiveChip
              icon={
                filters.private ? (
                  <Lock size={13} aria-hidden />
                ) : (
                  <LayoutGrid size={13} aria-hidden />
                )
              }
              label={whereLabel}
              title="Change where to look"
              onClear={() => clear("where")}
            />
          ) : (
            <MenuTrigger asChild>
              <button type="button" className={cn(pillBase, pillIdle)}>
                <LayoutGrid size={13} aria-hidden /> In
                <ChevronDown size={11} aria-hidden className="-mr-0.5 opacity-60" />
              </button>
            </MenuTrigger>
          )}
          <MenuContent
            onCloseAutoFocus={closeFocus}
            className={cn(LAYER, "max-h-[340px] w-[240px]")}
          >
            {context.currentPage ? (
              <>
                <MenuItem
                  icon={<PageIcon icon={null} size={15} />}
                  onSelect={() =>
                    set("where", {
                      within: context.currentPage!.id,
                      teamspaceId: "",
                      private: false,
                    })
                  }
                  description="This page and everything in it"
                >
                  Inside {context.currentPage.title || "Untitled"}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem
              icon={<Lock size={14} />}
              onSelect={() => set("where", { private: true, teamspaceId: "", within: "" })}
            >
              Private
            </MenuItem>
            {context.teamspaces.length ? (
              <>
                <MenuSeparator />
                <MenuLabel>Teamspaces</MenuLabel>
                {context.teamspaces.map((t) => (
                  <MenuItem
                    key={t.id}
                    icon={<LayoutGrid size={14} />}
                    onSelect={() => set("where", { teamspaceId: t.id, private: false, within: "" })}
                  >
                    {t.name}
                  </MenuItem>
                ))}
              </>
            ) : null}
          </MenuContent>
        </Menu>

        {/* Created by */}
        <Menu>
          {filters.createdBy ? (
            <ActiveChip
              icon={<User size={13} aria-hidden />}
              label={filterLabel(filters, "createdBy", names)}
              title="Change who created it"
              onClear={() => clear("createdBy")}
            />
          ) : (
            <MenuTrigger asChild>
              <button type="button" className={cn(pillBase, pillIdle)}>
                <User size={13} aria-hidden /> Created by
                <ChevronDown size={11} aria-hidden className="-mr-0.5 opacity-60" />
              </button>
            </MenuTrigger>
          )}
          <MenuContent
            onCloseAutoFocus={closeFocus}
            className={cn(LAYER, "max-h-[340px] w-[220px]")}
          >
            <MenuLabel>Created by</MenuLabel>
            {personItems("createdBy")}
          </MenuContent>
        </Menu>

        {/* Edited (when, and by whom) */}
        <Popover open={customOpen} onOpenChange={setCustomOpen}>
          <Menu>
            <PopoverAnchor className="flex shrink-0">
              {filters.edited ? (
                <ActiveChip
                  icon={<Calendar size={13} aria-hidden />}
                  label={editedLabel}
                  title="Change when it was edited"
                  onClear={() => clear("edited")}
                />
              ) : (
                <MenuTrigger asChild>
                  <button type="button" className={cn(pillBase, pillIdle)}>
                    <Calendar size={13} aria-hidden /> Edited
                    <ChevronDown size={11} aria-hidden className="-mr-0.5 opacity-60" />
                  </button>
                </MenuTrigger>
              )}
            </PopoverAnchor>
            <MenuContent onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[220px]")}>
              <MenuLabel>Last edited</MenuLabel>
              {(Object.keys(EDITED_LABELS) as (keyof typeof EDITED_LABELS)[]).map((edited) => (
                <MenuItem
                  key={edited}
                  icon={filters.edited === edited ? <Check size={14} /> : <Calendar size={14} />}
                  onSelect={() => set("edited", { edited, from: "", to: "" })}
                >
                  {EDITED_LABELS[edited]}
                </MenuItem>
              ))}
              <MenuItem
                icon={filters.edited === "custom" ? <Check size={14} /> : <Calendar size={14} />}
                // After the menu has closed and handed focus back, so the popover keeps it.
                onSelect={() => {
                  toPopover.current = true;
                  setTimeout(() => setCustomOpen(true), 0);
                }}
              >
                Custom range…
              </MenuItem>
              <MenuSeparator />
              <MenuSub>
                <MenuSubTrigger icon={<PenLine size={14} />}>Last edited by</MenuSubTrigger>
                <MenuSubContent className={cn(LAYER, "w-[220px]")}>
                  {personItems("editedBy")}
                </MenuSubContent>
              </MenuSub>
            </MenuContent>
          </Menu>
          <PopoverContent onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[260px] p-3")}>
            <CustomRange
              filters={filters}
              onApply={(from, to) => {
                setCustomOpen(false);
                if (from || to) set("edited", { edited: "custom", from, to });
              }}
            />
          </PopoverContent>
        </Popover>

        {filters.editedBy ? (
          <Menu>
            <ActiveChip
              icon={<PenLine size={13} aria-hidden />}
              label={filterLabel(filters, "editedBy", names)}
              title="Change who edited it last"
              onClear={() => clear("editedBy")}
            />
            <MenuContent
              onCloseAutoFocus={closeFocus}
              className={cn(LAYER, "max-h-[340px] w-[220px]")}
            >
              <MenuLabel>Last edited by</MenuLabel>
              {personItems("editedBy")}
            </MenuContent>
          </Menu>
        ) : null}

        <TogglePill
          onMouseDown={keepFocus}
          on={filters.titleOnly}
          onToggle={() => set("titleOnly", { titleOnly: !filters.titleOnly })}
          icon={<Type size={13} aria-hidden />}
        >
          Titles only
        </TogglePill>
        <TogglePill
          onMouseDown={keepFocus}
          on={filters.favorites}
          onToggle={() => set("favorites", { favorites: !filters.favorites })}
          icon={<Star size={13} aria-hidden />}
        >
          Favourites
        </TogglePill>
        <TogglePill
          onMouseDown={keepFocus}
          on={filters.shared}
          onToggle={() => set("shared", { shared: !filters.shared })}
          icon={<Share2 size={13} aria-hidden />}
        >
          Shared with me
        </TogglePill>

        {activeCount ? (
          <button
            type="button"
            onMouseDown={keepFocus}
            onClick={() => onChange(withoutFilters(filters), null)}
            className="easel-hover ml-auto h-7 shrink-0 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** A set filter: its label reopens its menu to change it; the × takes it off. */
export function ActiveChip({
  icon,
  label,
  title,
  onClear,
}: {
  icon: React.ReactNode;
  label: string;
  title: string;
  onClear: () => void;
}) {
  return (
    <span className={cn(pillBase, pillOn, "easel-fade max-w-[260px] gap-0 pl-0 pr-0")}>
      <MenuTrigger asChild>
        <button
          type="button"
          title={title}
          className="flex h-full min-w-0 items-center gap-1.5 rounded-l-[6px] pl-2.5 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {icon}
          <span className="truncate">{label}</span>
        </button>
      </MenuTrigger>
      <button
        type="button"
        // The chip goes away under the pointer; focus stays where it was.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClear}
        aria-label={`Remove filter: ${label}`}
        className="easel-hover mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] outline-none hover:bg-[var(--accent-bg)] hover:brightness-90 focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <X size={12} aria-hidden />
      </button>
    </span>
  );
}

export function TogglePill({
  on,
  onToggle,
  onMouseDown,
  icon,
  children,
}: {
  onMouseDown?: (e: React.MouseEvent) => void;
  on: boolean;
  onToggle: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onMouseDown={onMouseDown}
      onClick={onToggle}
      className={cn(pillBase, on ? pillOn : pillIdle)}
    >
      {icon}
      {children}
      {on ? <X size={12} aria-hidden className="-mr-0.5" /> : null}
    </button>
  );
}

function CustomRange({
  filters,
  onApply,
}: {
  filters: SearchFilters;
  onApply: (from: string, to: string) => void;
}) {
  const [from, setFrom] = useState(filters.edited === "custom" ? filters.from : "");
  const [to, setTo] = useState(filters.edited === "custom" ? filters.to : "");
  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(from, to);
      }}
    >
      <p className="text-[12px] font-medium text-[var(--text-secondary)]">Last edited between</p>
      <label className="flex items-center gap-2 text-[13px]">
        <span className="w-10 text-[var(--text-secondary)]">From</span>
        <Input
          autoFocus
          type="date"
          value={from}
          max={to || undefined}
          onChange={(e) => setFrom(e.target.value)}
          className="h-8 flex-1"
        />
      </label>
      <label className="flex items-center gap-2 text-[13px]">
        <span className="w-10 text-[var(--text-secondary)]">To</span>
        <Input
          type="date"
          value={to}
          min={from || undefined}
          onChange={(e) => setTo(e.target.value)}
          className="h-8 flex-1"
        />
      </label>
      <div className="flex justify-end gap-2 pt-1">
        <Button type="submit" size="sm" variant="primary" disabled={!from && !to}>
          Apply
        </Button>
      </div>
    </form>
  );
}
