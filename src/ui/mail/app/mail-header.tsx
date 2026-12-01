"use client";

import type { DatabaseStore } from "@/database/store";
import { FilterEditor } from "@/database/ui/filter-editor";
import { SortEditor } from "@/database/ui/sort-editor";
import { ViewIcon } from "@/database/ui/view-icon";
import { ViewSettingsButton } from "@/database/ui/view-settings";
import { describeFilter } from "@/database/views/dashboard/format";
import { cn } from "@/lib/cn";
import {
  ArrowDownUp,
  Check,
  ListFilter,
  MoreHorizontal,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Wand2,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { isTypingTarget, keysTakenElsewhere, useMailApp } from "./context";
import { folderOf } from "./model";
import { ViewMenuItems } from "./view-actions";

const iconClass =
  "easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

const count = (filter: { conditions?: unknown[] } | null | undefined): number =>
  (filter?.conditions ?? []).reduce<number>(
    (n, c) =>
      n +
      (c && typeof c === "object" && "conditions" in c
        ? count(c as { conditions?: unknown[] })
        : 1),
    0,
  );

/**
 * The top of a mail view, Notion Mail's: the view's name on the left; Auto label, filter, sort,
 * display options and ⋯ on the right. The filter and sort are the database's own editors, so a
 * view filters on any property, including ones the member added.
 */
export function MailHeader({
  store,
  onEditView,
}: {
  store: DatabaseStore;
  onEditView: () => void;
}) {
  const { boot, editLabel, syncAll, syncing, openSettings } = useMailApp();
  const view = store.view;
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const query = store.localState.search ?? "";

  useEffect(() => {
    const open = () => {
      setSearching(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.metaKey ||
        e.ctrlKey ||
        isTypingTarget(e.target) ||
        keysTakenElsewhere()
      )
        return;
      e.preventDefault();
      open();
    };
    window.addEventListener("easel:mail-search", open);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("easel:mail-search", open);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    if (!query) setSearching(false);
  }, [view?.id]);

  if (!view || !store.database) return null;
  const folder = folderOf(view);
  const viewFilters = folder || view.options.hideFilterBar ? 0 : count(view.filter);
  const localFilter = store.localState.filter;
  const filterCount = viewFilters + (localFilter ? 1 : 0);
  const sortCount = view.sorts.length;
  const localWords = localFilter ? describeFilter(localFilter, store.database.properties) : null;
  const unread = folder === "inbox" ? boot.folders.inbox.unread : 0;

  return (
    <div className="sticky top-0 z-20 -mx-1 bg-[var(--bg-primary)] px-1 pb-1 pt-3">
      <div className="flex h-9 items-center gap-1">
        {searching || query ? (
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2">
            <Search size={15} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              ref={searchRef}
              data-bare=""
              value={query}
              onChange={(e) => store.setLocalState((s) => ({ ...s, search: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  store.setLocalState((s) => ({ ...s, search: "" }));
                  setSearching(false);
                  e.currentTarget.blur();
                }
              }}
              placeholder={`Search ${view.name}`}
              aria-label={`Search ${view.name}`}
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            <button
              type="button"
              aria-label="Close search"
              onClick={() => {
                store.setLocalState((s) => ({ ...s, search: "" }));
                setSearching(false);
              }}
              className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
            >
              <X size={13} />
            </button>
          </label>
        ) : (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover -ml-1 flex h-8 min-w-0 items-center gap-2 rounded-[6px] px-1.5 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                <ViewIcon view={view} size={17} className="shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate text-[15px] font-semibold">{view.name}</span>
                {unread ? (
                  <span className="text-[13px] font-normal tabular-nums text-[var(--text-tertiary)]">
                    {unread} unread
                  </span>
                ) : null}
              </button>
            </MenuTrigger>
            <MenuContent align="start" className="w-[220px]">
              <ViewMenuItems store={store} view={view} onEdit={onEditView} />
            </MenuContent>
          </Menu>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {boot.ai && !searching && !query ? (
            <button
              type="button"
              onClick={() => editLabel(null, true)}
              className="easel-hover mr-1 inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] max-sm:hidden"
            >
              <Wand2 size={14} />
              Auto label
            </button>
          ) : null}

          {!searching && !query ? (
            <Tooltip label="Search" shortcut="/">
              <button
                type="button"
                aria-label="Search"
                className={iconClass}
                onClick={() => {
                  setSearching(true);
                  requestAnimationFrame(() => searchRef.current?.focus());
                }}
              >
                <Search size={16} />
              </button>
            </Tooltip>
          ) : null}

          <Popover open={filterOpen} onOpenChange={setFilterOpen}>
            <Tooltip label="Filter" disabled={filterOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={filterCount ? `Filter, ${filterCount} active` : "Filter"}
                  className={cn(
                    iconClass,
                    filterCount &&
                      "w-auto gap-1 px-1.5 text-[var(--accent-text)] hover:text-[var(--accent-text)]",
                  )}
                >
                  <ListFilter size={16} />
                  {filterCount ? (
                    <span className="text-[13px] font-medium tabular-nums">{filterCount}</span>
                  ) : null}
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent
              align="end"
              collisionPadding={16}
              className="w-[min(460px,var(--radix-popover-content-available-width))] p-0"
            >
              <FilterEditor store={store} aiPrompt />
            </PopoverContent>
          </Popover>

          <Popover open={sortOpen} onOpenChange={setSortOpen}>
            <Tooltip label="Sort" disabled={sortOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Sort"
                  className={cn(iconClass, sortCount > 1 && "text-[var(--accent-text)]")}
                >
                  <ArrowDownUp size={16} />
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent
              align="end"
              collisionPadding={16}
              className="w-[min(360px,var(--radix-popover-content-available-width))] p-0"
            >
              <SortEditor store={store} />
            </PopoverContent>
          </Popover>

          <ViewSettingsButton
            store={store}
            className={iconClass}
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            onOpenFilter={() => setFilterOpen(true)}
            onOpenSort={() => setSortOpen(true)}
            onSubscribe={() => {}}
          />

          <Menu>
            <Tooltip label="More">
              <MenuTrigger asChild>
                <button type="button" aria-label="More" className={iconClass}>
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="end" className="w-[240px]">
              <MenuLabel>This view</MenuLabel>
              <Toggle
                on={view.options.mailThreads !== false}
                label="Group conversations"
                onToggle={(on) =>
                  void store.updateView({ options: { ...view.options, mailThreads: on } })
                }
              />
              <Toggle
                on={view.options.mailSections !== false}
                label="Sections by date"
                onToggle={(on) =>
                  void store.updateView({ options: { ...view.options, mailSections: on } })
                }
              />
              <Toggle
                on={(view.visibleProperties ?? []).includes(boot.database!.props.preview)}
                label="Show preview text"
                onToggle={(on) => {
                  const preview = boot.database!.props.preview;
                  const visible = (view.visibleProperties ?? []).filter((id) => id !== preview);
                  void store.updateView({
                    visibleProperties: on ? [...visible, preview] : visible,
                  });
                }}
              />
              <Toggle
                on={(view.visibleProperties ?? []).includes(boot.database!.props.source)}
                label="Show which inbox"
                onToggle={(on) => {
                  const source = boot.database!.props.source;
                  const visible = (view.visibleProperties ?? []).filter((id) => id !== source);
                  void store.updateView({ visibleProperties: on ? [...visible, source] : visible });
                }}
              />
              <MenuItem
                icon={<SlidersHorizontal size={15} />}
                onSelect={() => setSettingsOpen(true)}
              >
                Layout and properties
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={<RefreshCw size={15} className={cn(syncing && "easel-spin")} />}
                onSelect={() => syncAll()}
              >
                Check for new mail
              </MenuItem>
              <MenuItem
                icon={<SlidersHorizontal size={15} />}
                onSelect={() => openSettings("general")}
              >
                Mail settings
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>

      {localFilter && localWords ? (
        <div className="mt-1 flex items-center gap-1.5">
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--accent-bg)] pl-2 pr-1 text-[12px] text-[var(--accent-text)]">
            <ListFilter size={12} />
            {localWords}
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => store.setLocalState((s) => ({ ...s, filter: undefined }))}
              className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--accent-bg-hover)]"
            >
              <X size={11} />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Toggle({
  on,
  label,
  onToggle,
}: { on: boolean; label: string; onToggle: (on: boolean) => void }) {
  return (
    <MenuItem
      onSelect={(e) => {
        e.preventDefault();
        onToggle(!on);
      }}
      icon={<span className="w-4" />}
    >
      <span className="flex items-center justify-between gap-3">
        {label}
        {on ? <Check size={14} className="text-[var(--text-secondary)]" /> : null}
      </span>
    </MenuItem>
  );
}
