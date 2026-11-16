"use client";

import { cn } from "@/lib/cn";
import {
  ArrowDownUp,
  Calendar,
  Check,
  ChevronDown,
  LayoutGrid,
  Lock,
  PenLine,
  Plus,
  Share2,
  Star,
  User,
} from "@/ui/icons";
import { Avatar } from "../avatar";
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
import { ActiveChip, type FilterBarContext, LAYER, TYPE_ORDER } from "./filter-bar";
import { filterLabel } from "./query-syntax";
import {
  EDITED_LABELS,
  type FilterKey,
  SORT_LABELS,
  type SearchFilters,
  type SearchSort,
  TYPE_LABELS,
  activeFilterCount,
  clearFilter,
  isFilterSet,
  withoutFilters,
} from "./search-params";

/** What quick find searches: pages (and everything page-like), or conversations with agents. */
export type QuickScope = "pages" | "chats";

const chip =
  "easel-hover flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-[13.5px] leading-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)]";
const quiet =
  "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
const chosen = "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]";

/**
 * Quick find's one row of filters: where to search (Pages or Chats), then the filters people
 * reach for most (Title only, Created by, In) as quiet text buttons, and the rest behind
 * "+ Filter". A set filter turns into a chip with its value and a ×. ←/→ walk the row; ↑ or
 * Escape hand focus back to the search field.
 */
export function QuickFilterBar({
  filters,
  onChange,
  context,
  scope,
  onScope,
  chats,
  onEscape,
  focusAfter,
  className,
}: {
  filters: SearchFilters;
  onChange: (next: SearchFilters, changed: FilterKey | "sort" | null) => void;
  context: FilterBarContext;
  scope: QuickScope;
  onScope: (scope: QuickScope) => void;
  /** Whether Chats is offered (the person can use Easel Agent). */
  chats: boolean;
  onEscape?: () => void;
  focusAfter?: () => void;
  className?: string;
}) {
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

  const closeFocus = (event: Event) => {
    if (!focusAfter) return;
    event.preventDefault();
    focusAfter();
  };
  // A click keeps the caret in the search field (keyboard use moves focus as usual).
  const keepFocus = focusAfter ? (e: React.MouseEvent) => e.preventDefault() : undefined;

  const onRowKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])")];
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

  const people = (field: "createdBy" | "editedBy") => (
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

  const whereItems = (
    <>
      {context.currentPage ? (
        <>
          <MenuItem
            icon={<PageIcon icon={null} size={15} />}
            onSelect={() =>
              set("where", { within: context.currentPage!.id, teamspaceId: "", private: false })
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
    </>
  );

  const typeItems = TYPE_ORDER.map((type) => (
    <MenuItem
      key={type || "all"}
      icon={filters.type === type ? <Check size={14} /> : <span />}
      onSelect={() => set("type", { type })}
    >
      {type ? TYPE_LABELS[type] : "Everything"}
    </MenuItem>
  ));

  const editedItems = (Object.keys(EDITED_LABELS) as (keyof typeof EDITED_LABELS)[]).map(
    (edited) => (
      <MenuItem
        key={edited}
        icon={filters.edited === edited ? <Check size={14} /> : <Calendar size={14} />}
        onSelect={() => set("edited", { edited, from: "", to: "" })}
      >
        {EDITED_LABELS[edited]}
      </MenuItem>
    ),
  );

  const scopeTab = (value: QuickScope, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={scope === value}
      onMouseDown={keepFocus}
      onClick={() => onScope(value)}
      className={cn(chip, scope === value ? chosen : quiet)}
    >
      {label}
    </button>
  );

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      onKeyDown={onRowKeyDown}
      data-filter-row="filters"
      role="toolbar"
      aria-label="Filters"
    >
      <div role="tablist" aria-label="Search in" className="flex shrink-0 items-center gap-0.5">
        {scopeTab("pages", "Pages")}
        {chats ? scopeTab("chats", "Chats") : null}
      </div>

      {scope === "pages" ? (
        <>
          <span className="mx-1.5 h-4 w-px shrink-0 bg-[var(--border-strong)]" aria-hidden />

          <button
            type="button"
            aria-pressed={filters.titleOnly}
            onMouseDown={keepFocus}
            onClick={() => set("titleOnly", { titleOnly: !filters.titleOnly })}
            className={cn(
              chip,
              filters.titleOnly
                ? "bg-[var(--accent-bg)] text-[var(--accent-text)] hover:brightness-[0.97]"
                : quiet,
            )}
          >
            <span aria-hidden className="text-[13px] font-medium leading-none tracking-[-0.02em]">
              Aa
            </span>
            Title only
          </button>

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
                <button type="button" className={cn(chip, quiet)}>
                  <User size={15} aria-hidden /> Created by
                  <ChevronDown size={13} aria-hidden className="-mr-1 opacity-60" />
                </button>
              </MenuTrigger>
            )}
            <MenuContent
              onCloseAutoFocus={closeFocus}
              className={cn(LAYER, "max-h-[340px] w-[220px]")}
            >
              <MenuLabel>Created by</MenuLabel>
              {people("createdBy")}
            </MenuContent>
          </Menu>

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
                label={filterLabel(filters, "where", names)}
                title="Change where to look"
                onClear={() => clear("where")}
              />
            ) : (
              <MenuTrigger asChild>
                <button type="button" className={cn(chip, quiet)}>
                  <PageIcon icon={null} size={15} /> In
                  <ChevronDown size={13} aria-hidden className="-mr-1 opacity-60" />
                </button>
              </MenuTrigger>
            )}
            <MenuContent
              onCloseAutoFocus={closeFocus}
              className={cn(LAYER, "max-h-[340px] w-[240px]")}
            >
              {whereItems}
            </MenuContent>
          </Menu>

          {filters.type ? (
            <Menu>
              <ActiveChip
                icon={<LayoutGrid size={13} aria-hidden />}
                label={TYPE_LABELS[filters.type]}
                title="Change the type"
                onClear={() => clear("type")}
              />
              <MenuContent onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[200px]")}>
                {typeItems}
              </MenuContent>
            </Menu>
          ) : null}

          {filters.edited ? (
            <Menu>
              <ActiveChip
                icon={<Calendar size={13} aria-hidden />}
                label={filterLabel(filters, "edited", names)}
                title="Change when it was edited"
                onClear={() => clear("edited")}
              />
              <MenuContent onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[200px]")}>
                {editedItems}
              </MenuContent>
            </Menu>
          ) : null}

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
                {people("editedBy")}
              </MenuContent>
            </Menu>
          ) : null}

          {filters.favorites ? (
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={() => set("favorites", { favorites: false })}
              aria-label="Remove filter: Favourites"
              className={cn(chip, "bg-[var(--accent-bg)] text-[var(--accent-text)]")}
            >
              <Star size={14} aria-hidden /> Favourites
            </button>
          ) : null}
          {filters.shared ? (
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={() => set("shared", { shared: false })}
              aria-label="Remove filter: Shared with me"
              className={cn(chip, "bg-[var(--accent-bg)] text-[var(--accent-text)]")}
            >
              <Share2 size={14} aria-hidden /> Shared with me
            </button>
          ) : null}

          <Menu>
            <MenuTrigger asChild>
              <button type="button" className={cn(chip, quiet, "text-[var(--text-tertiary)]")}>
                <Plus size={15} aria-hidden /> Filter
              </button>
            </MenuTrigger>
            <MenuContent onCloseAutoFocus={closeFocus} className={cn(LAYER, "w-[220px]")}>
              <MenuSub>
                <MenuSubTrigger icon={<LayoutGrid size={14} />}>Type</MenuSubTrigger>
                <MenuSubContent className={cn(LAYER, "w-[200px]")}>{typeItems}</MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<Calendar size={14} />}>Last edited</MenuSubTrigger>
                <MenuSubContent className={cn(LAYER, "w-[200px]")}>{editedItems}</MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<PenLine size={14} />}>Last edited by</MenuSubTrigger>
                <MenuSubContent className={cn(LAYER, "max-h-[340px] w-[220px]")}>
                  {people("editedBy")}
                </MenuSubContent>
              </MenuSub>
              <MenuSeparator />
              <MenuItem
                icon={filters.favorites ? <Check size={14} /> : <Star size={14} />}
                onSelect={() => set("favorites", { favorites: !filters.favorites })}
              >
                Favourites
              </MenuItem>
              <MenuItem
                icon={filters.shared ? <Check size={14} /> : <Share2 size={14} />}
                onSelect={() => set("shared", { shared: !filters.shared })}
              >
                Shared with me
              </MenuItem>
              <MenuSeparator />
              <MenuSub>
                <MenuSubTrigger icon={<ArrowDownUp size={14} />}>
                  Sort: {SORT_LABELS[filters.sort]}
                </MenuSubTrigger>
                <MenuSubContent className={cn(LAYER, "w-[200px]")}>
                  {(Object.keys(SORT_LABELS) as SearchSort[]).map((sort) => (
                    <MenuItem
                      key={sort}
                      icon={filters.sort === sort ? <Check size={14} /> : <span />}
                      onSelect={() => set("sort", { sort })}
                    >
                      {SORT_LABELS[sort]}
                    </MenuItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
            </MenuContent>
          </Menu>

          {activeCount ? (
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={() => onChange(withoutFilters(filters), null)}
              className={cn(chip, quiet, "ml-auto")}
            >
              Clear
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
