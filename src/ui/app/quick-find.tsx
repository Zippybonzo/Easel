"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet, apiPost } from "@/lib/fetcher";
import { isMac, mod } from "@/lib/keyboard";
import { workspacePath } from "@/lib/paths";
import { useIsMobile } from "@/lib/use-media-query";
import type { SearchHit } from "@/server/search";
import {
  Calendar,
  Clock,
  Database,
  FileText,
  Keyboard,
  LayoutGrid,
  Loader2,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  User,
  X,
} from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { iconButtonClass } from "../button";
import { openContextMenuAt } from "../context-menu";
import { ErrorNotice } from "../error-boundary";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../menu";
import { markOnboardingStep } from "../onboarding/use-onboarding";
import { PageIcon, type PageIconValue } from "../page-icon";
import { crumbFor } from "../search/crumbs";
import { Highlight, matchParts } from "../search/highlight";
import { blockHash, flashBlock } from "../search/jump";
import { type PreviewCache, PreviewPane, type PreviewSeed } from "../search/preview-pane";
import { EMPTY_SEARCH, type SearchEdited, searchQueryString } from "../search/search-params";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { type NavIntent, announceNavigation } from "./nav-intent";
import { PageContextMenu } from "./page-actions";
import { resolveTheme, useTheme, useWorkspace } from "./providers";
import { matchRecents } from "./quick-find-match";
import { openShortcutsHelp } from "./shortcuts-help";

type RecentItem = {
  id: string;
  title: string;
  icon_json: string | null;
  kind?: "page" | "database" | "base";
  teamspace_id?: string | null;
};
type Member = { id: string; name: string; avatarUrl: string | null };
type Teamspace = { id: string; name: string };

type Filters = {
  titleOnly: boolean;
  createdBy: Member | null;
  teamspace: Teamspace | null;
  kind: "page" | "database" | "base" | null;
  after: { label: string; value: string; edited: SearchEdited } | null;
};

const emptyFilters: Filters = {
  titleOnly: false,
  createdBy: null,
  teamspace: null,
  kind: null,
  after: null,
};

const daysAgo = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
};

const DATE_RANGES = [
  { label: "Past day", value: () => daysAgo(1), edited: "day" },
  { label: "Past week", value: () => daysAgo(7), edited: "week" },
  { label: "Past month", value: () => daysAgo(30), edited: "month" },
  { label: "Past year", value: () => daysAgo(365), edited: "year" },
] as const;

/** The search screen's address for what quick find is showing, filters included. */
function searchScreenQuery(query: string, filters: Filters): string {
  return searchQueryString({
    ...EMPTY_SEARCH,
    q: query.trim(),
    teamspaceId: filters.teamspace?.id ?? "",
    createdBy: filters.createdBy?.id ?? "",
    titleOnly: filters.titleOnly,
    type: filters.kind === "page" || filters.kind === "database" ? filters.kind : "",
    edited: filters.after?.edited ?? "",
  });
}

const parseIcon = (json: string | null): PageIconValue => {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

function bucketFor(iso: string | null): string {
  if (!iso) return "Older";
  const then = new Date(iso).getTime();
  const days = (Date.now() - then) / 86_400_000;
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  if (days < 7) return "Past week";
  if (days < 30) return "Past month";
  return "Older";
}

export function QuickFind({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const router = useRouter();
  const { preference, setTheme } = useTheme();
  const isDarkNow = resolveTheme(preference) !== "light";
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const searchRequest = useRef(0);
  const [value, setValue] = useState("");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [members, setMembers] = useState<Member[]>([]);
  const [teamspaces, setTeamspaces] = useState<Teamspace[]>([]);
  const previewCache = useRef<PreviewCache>(new Map());
  const [target, setTarget] = useState<{ pageId: string; blockId: string } | null>(null);
  // Set once the person moves the highlight themselves (arrows, pointer); search results that
  // arrive afterwards leave it where they put it.
  const userMoved = useRef(false);
  const localIds = useRef<string[]>([]);
  // Radix only hands focus back to a Dialog trigger, and quick find opens from a shortcut, so
  // it remembers where focus was (often the caret in a page title) and returns it there.
  const returnFocus = useRef<HTMLElement | null>(null);
  if (open && !returnFocus.current && typeof document !== "undefined")
    returnFocus.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
  const isMobile = useIsMobile();
  // A create action in flight ignores a second Enter, so one press makes one page.
  const creating = useRef(false);

  useEffect(() => {
    if (!open) return;
    creating.current = false;
    markOnboardingStep("search");
    setQuery("");
    setHits([]);
    setValue("");
    setSearchFailed(false);
    setFilters(emptyFilters);
    setTarget(null);
    previewCache.current = new Map();
    // The page you're on isn't somewhere to go, so the first recent is the one before it:
    // ⌘K then Enter takes you back.
    const here = location.pathname.split("/")[1] ?? "";
    apiGet<RecentItem[]>("/api/pages/recent")
      .then((r: any) => {
        const list: RecentItem[] = (
          Array.isArray(r) ? r : ((r as any).recent ?? (r as any).hits ?? [])
        ).filter((item: RecentItem) => item.id !== here);
        setRecent(list);
        // cmdk will already have highlighted the first action; the previous page wins.
        if (list[0])
          setValue((current) =>
            !current || current.startsWith("action:") ? `page:${list[0]!.id}` : current,
          );
      })
      .catch(() => {});
    apiGet<{ users: Member[] }>("/api/members")
      .then((r) => setMembers(r.users ?? []))
      .catch(() => {});
    apiGet<{ teamspaces: Teamspace[] }>("/api/teamspaces")
      .then((r) => setTeamspaces(r.teamspaces ?? []))
      .catch(() => {});
  }, [open]);

  const search = useMemo(
    () =>
      debounce(async (text: string, active: Filters, requestId: number) => {
        if (!text.trim()) {
          setHits([]);
          setSearchFailed(false);
          setLoading(false);
          return;
        }
        try {
          const params = new URLSearchParams({ q: text, limit: "30", typos: "1" });
          if (active.titleOnly) params.set("titleOnly", "1");
          if (active.createdBy) params.set("createdBy", active.createdBy.id);
          if (active.teamspace) params.set("teamspaceId", active.teamspace.id);
          if (active.kind) params.set("types", active.kind);
          if (active.after) params.set("after", active.after.value);
          const res = await apiGet<{ hits: SearchHit[] }>(`/api/search?${params}`);
          if (requestId !== searchRequest.current) return;
          setHits(res.hits);
          setSearchFailed(false);
          // A recent page that matched while you typed is already highlighted; keep it, and
          // keep wherever you moved the highlight yourself.
          const local = localIds.current;
          setValue((current) => {
            if (userMoved.current) return current;
            if (local[0])
              return current.startsWith("page:") && local.includes(current.slice(5))
                ? current
                : `page:${local[0]}`;
            const first = res.hits[0];
            return first ? `page:${first.pageId}` : "action:create-from-query";
          });
        } catch {
          if (requestId !== searchRequest.current) return;
          setHits([]);
          setValue((current) => (localIds.current.length ? current : ""));
          setSearchFailed(true);
        } finally {
          if (requestId === searchRequest.current) setLoading(false);
        }
      }, 150),
    [],
  );

  useEffect(() => () => search.cancel(), [search]);

  // Pages you visited recently that match what you typed, shown at once above the server's
  // results. Filters the recents can't answer (creator, edit date) leave them out.
  const local = useMemo(() => {
    if (!query.trim() || filters.createdBy || filters.after) return [];
    return matchRecents(
      recent.filter(
        (r) =>
          (!filters.kind || (r.kind ?? "page") === filters.kind) &&
          (!filters.teamspace || r.teamspace_id === filters.teamspace.id),
      ),
      query,
    );
  }, [query, recent, filters]);
  localIds.current = local.map((r) => r.id);
  const firstLocal = local[0]?.id;

  useEffect(() => {
    userMoved.current = false;
    const requestId = ++searchRequest.current;
    setLoading(!!query.trim());
    setSearchFailed(false);
    search(query, filters, requestId);
  }, [query, filters, search]);

  useEffect(() => {
    if (firstLocal && !userMoved.current) setValue(`page:${firstLocal}`);
  }, [firstLocal]);

  const retrySearch = useCallback(() => {
    const requestId = ++searchRequest.current;
    setLoading(!!query.trim());
    setSearchFailed(false);
    search(query, filters, requestId);
  }, [query, filters, search]);

  const go = useCallback(
    (path: string) => {
      onOpenChange(false);
      router.push(path);
    },
    [onOpenChange, router],
  );

  const searching = !!query.trim();
  const selectedPageId = value.startsWith("page:") ? value.slice(5) : null;
  // The heading or toggle picked in the preview belongs to the highlighted page only.
  const blockId = target && target.pageId === selectedPageId ? target.blockId : null;

  const openPage = useCallback(
    (intent: NavIntent, block: string | null = blockId) => {
      const jumpTo = block && intent.id === selectedPageId ? block : null;
      announceNavigation(intent);
      go(`/${intent.id}${blockHash(jumpTo)}`);
      // The editor only reads the hash when it mounts, so a page that is already open needs a nudge.
      if (jumpTo && location.pathname === `/${intent.id}`) flashBlock(jumpTo);
    },
    [go, blockId, selectedPageId],
  );

  const teamspaceNames = useMemo(
    () => new Map(teamspaces.map((t) => [t.id, t.name])),
    [teamspaces],
  );

  const seed = useMemo((): PreviewSeed | null => {
    if (!selectedPageId) return null;
    const hit = hits.find((h) => h.pageId === selectedPageId);
    if (hit)
      return {
        id: hit.pageId,
        title: hit.title,
        icon: hit.icon,
        kind: hit.kind,
        crumb: crumbFor(
          hit.teamspaceId ? teamspaceNames.get(hit.teamspaceId) : undefined,
          hit.path,
        ),
      };
    const item = recent.find((r) => r.id === selectedPageId);
    if (item)
      return {
        id: item.id,
        title: item.title,
        icon: parseIcon(item.icon_json),
        kind: item.kind ?? "page",
        crumb: crumbFor(item.teamspace_id ? teamspaceNames.get(item.teamspace_id) : undefined, []),
      };
    return { id: selectedPageId, title: "", icon: null, kind: "page" };
  }, [selectedPageId, hits, recent, teamspaceNames]);

  // The server's results, less the recent pages already listed above them.
  const serverHits = useMemo(() => {
    const shown = new Set(local.map((r) => r.id));
    return shown.size ? hits.filter((hit) => !shown.has(hit.pageId)) : hits;
  }, [hits, local]);
  // Titles that match despite a typo come after everything that matched as typed.
  const similarHits = useMemo(() => serverHits.filter((hit) => hit.similar), [serverHits]);

  const grouped = useMemo(() => {
    const buckets = new Map<string, SearchHit[]>();
    for (const hit of serverHits) {
      if (hit.similar) continue;
      const key = bucketFor(hit.lastEditedAt);
      const list = buckets.get(key);
      if (list) list.push(hit);
      else buckets.set(key, [hit]);
    }
    return [...buckets.entries()];
  }, [serverHits]);

  const activeFilterCount =
    (filters.titleOnly ? 1 : 0) +
    (filters.createdBy ? 1 : 0) +
    (filters.teamspace ? 1 : 0) +
    (filters.kind ? 1 : 0) +
    (filters.after ? 1 : 0);

  // A Radix dialog: focus stays inside while it's open, the page behind is inert, Escape and a
  // click outside close it (an open filter menu takes the Escape first), and focus goes back to
  // where it was, e.g. the caret in the page title.
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-[70] bg-[var(--bg-overlay)]" />
        <div className="pointer-events-none fixed inset-0 z-[70] flex items-start justify-center sm:pt-[8vh]">
          <DialogPrimitive.Content
            asChild
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const back = returnFocus.current;
              returnFocus.current = null;
              if (back?.isConnected) back.focus({ preventScroll: true });
            }}
          >
            <Command
              label="Quick find"
              shouldFilter={false}
              value={value}
              onValueChange={setValue}
              loop
              className="easel-modal pointer-events-auto flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-primary)] sm:h-auto sm:max-h-[78vh] sm:w-[min(960px,calc(100vw-32px))] sm:rounded-[14px] md:h-[min(620px,80vh)] md:max-h-none"
              style={{
                boxShadow: "var(--shadow-popover)",
                paddingTop: "var(--safe-top)",
                paddingBottom: "var(--safe-bottom)",
              }}
              onKeyDown={(e) => {
                if (e.defaultPrevented) return;
                if (
                  ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(e.key) ||
                  (e.ctrlKey && ["n", "p", "j", "k"].includes(e.key))
                )
                  userMoved.current = true;
                if (
                  (isMac ? e.metaKey : e.ctrlKey) &&
                  !e.altKey &&
                  (e.code === "KeyK" || (isMac && e.code === "KeyP"))
                ) {
                  // ⌘K again steps down the list (⌘⇧K back up), so ⌘K ⌘K ↵ goes back two
                  // pages. ⌘P does the same rather than printing. (Ctrl+P elsewhere stays
                  // cmdk's "previous".)
                  e.preventDefault();
                  userMoved.current = true;
                  const items = [
                    ...e.currentTarget.querySelectorAll<HTMLElement>(
                      "[cmdk-item]:not([data-disabled='true'])",
                    ),
                  ];
                  const at = items.findIndex((item) => item.dataset.selected === "true");
                  const step = e.shiftKey ? -1 : 1;
                  const next = items.length
                    ? items[(at + step + items.length) % items.length]
                    : undefined;
                  const nextValue = next?.getAttribute("data-value");
                  if (next && nextValue) {
                    setValue(nextValue);
                    next.scrollIntoView({ block: "nearest" });
                  }
                  return;
                }
                if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                  e.preventDefault();
                  openContextMenuAt(
                    e.currentTarget.querySelector("[cmdk-item][data-selected='true']"),
                  );
                }
                if (
                  e.key === "ArrowRight" &&
                  !e.shiftKey &&
                  !e.altKey &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  e.target instanceof HTMLInputElement &&
                  e.target.selectionStart === e.target.value.length &&
                  e.target.selectionEnd === e.target.value.length
                ) {
                  // Move into the preview: its outline first, otherwise its first toggle or heading.
                  const root = e.currentTarget;
                  const into =
                    root.querySelector<HTMLElement>("[data-preview-outline] [tabindex='0']") ??
                    root.querySelector<HTMLElement>(
                      "aside[aria-label='Preview'] [data-preview-target]",
                    ) ??
                    root.querySelector<HTMLElement>("aside[aria-label='Preview'] [aria-expanded]");
                  if (into) {
                    e.preventDefault();
                    into.focus();
                  }
                }
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && selectedPageId) {
                  e.preventDefault();
                  window.open(`/${selectedPageId}${blockHash(blockId)}`, "_blank", "noopener");
                  onOpenChange(false);
                }
              }}
            >
              <DialogPrimitive.Title className="sr-only">Quick find</DialogPrimitive.Title>
              <p className="sr-only" role="status" aria-live="polite">
                {searching && !loading && !searchFailed
                  ? local.length + serverHits.length
                    ? new Intl.PluralRules("en").select(local.length + serverHits.length) === "one"
                      ? "1 result"
                      : `${local.length + serverHits.length} results`
                    : "No results"
                  : ""}
              </p>
              <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
                <Search size={16} className="shrink-0 text-[var(--text-tertiary)]" />
                <Command.Input
                  autoFocus
                  data-bare
                  value={query}
                  onValueChange={setQuery}
                  placeholder={`Search in ${workspace.name}…`}
                  className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
                {loading ? (
                  <Loader2
                    size={14}
                    role="status"
                    aria-label="Searching"
                    className="easel-spin shrink-0 text-[var(--text-tertiary)]"
                  />
                ) : null}
                <DialogPrimitive.Close
                  aria-label="Close search"
                  className={cn(iconButtonClass, "sm:hidden")}
                >
                  <X size={16} />
                </DialogPrimitive.Close>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-4 py-2">
                <FilterPill
                  active={filters.titleOnly}
                  onClick={() => setFilters((f) => ({ ...f, titleOnly: !f.titleOnly }))}
                >
                  <span className="text-[11px] font-semibold">Aa</span> Title only
                </FilterPill>

                <FilterMenu
                  label="Created by"
                  icon={<User size={14} />}
                  active={filters.createdBy?.name}
                  onClear={() => setFilters((f) => ({ ...f, createdBy: null }))}
                >
                  <MenuLabel>Created by</MenuLabel>
                  {members.length ? (
                    members.map((m) => (
                      <MenuItem
                        key={m.id}
                        icon={<Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={18} />}
                        onSelect={() => setFilters((f) => ({ ...f, createdBy: m }))}
                      >
                        {m.name}
                      </MenuItem>
                    ))
                  ) : (
                    <MenuItem disabled>No members found</MenuItem>
                  )}
                </FilterMenu>

                <FilterMenu
                  label="In"
                  icon={<LayoutGrid size={14} />}
                  active={filters.teamspace?.name}
                  onClear={() => setFilters((f) => ({ ...f, teamspace: null }))}
                >
                  <MenuLabel>Teamspace</MenuLabel>
                  {teamspaces.length ? (
                    teamspaces.map((t) => (
                      <MenuItem
                        key={t.id}
                        onSelect={() => setFilters((f) => ({ ...f, teamspace: t }))}
                      >
                        {t.name}
                      </MenuItem>
                    ))
                  ) : (
                    <MenuItem disabled>No teamspaces found</MenuItem>
                  )}
                </FilterMenu>

                {filters.kind ? (
                  <ActivePill
                    label={filters.kind === "database" ? "Databases" : "Pages"}
                    onClear={() => setFilters((f) => ({ ...f, kind: null }))}
                  />
                ) : null}
                {filters.after ? (
                  <ActivePill
                    label={filters.after.label}
                    onClear={() => setFilters((f) => ({ ...f, after: null }))}
                  />
                ) : null}

                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      className="easel-hover flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Plus size={14} /> Filter
                    </button>
                  </MenuTrigger>
                  <MenuContent className="w-[220px]">
                    <MenuLabel>Type</MenuLabel>
                    <MenuItem
                      icon={<FileText size={15} />}
                      onSelect={() => setFilters((f) => ({ ...f, kind: "page" }))}
                    >
                      Pages
                    </MenuItem>
                    <MenuItem
                      icon={<Database size={15} />}
                      onSelect={() => setFilters((f) => ({ ...f, kind: "database" }))}
                    >
                      Databases
                    </MenuItem>
                    <MenuSeparator />
                    <MenuLabel>Last edited</MenuLabel>
                    {DATE_RANGES.map((range) => (
                      <MenuItem
                        key={range.label}
                        icon={<Calendar size={15} />}
                        onSelect={() =>
                          setFilters((f) => ({
                            ...f,
                            after: {
                              label: range.label,
                              value: range.value(),
                              edited: range.edited,
                            },
                          }))
                        }
                      >
                        {range.label}
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>

                {activeFilterCount ? (
                  <button
                    type="button"
                    className="easel-hover ml-auto rounded-[8px] px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    onClick={() => setFilters(emptyFilters)}
                  >
                    Reset
                  </button>
                ) : null}
              </div>

              <div className="flex min-h-0 flex-1">
                <Command.List
                  className="easel-scroll min-w-0 flex-1 overflow-y-auto p-1.5"
                  onPointerMove={() => {
                    userMoved.current = true;
                  }}
                >
                  <Command.Empty className="flex flex-col items-center gap-2 px-3 py-10 text-center text-[13px] text-[var(--text-secondary)]">
                    {searchFailed ? (
                      <ErrorNotice compact title="Search failed" onRetry={retrySearch} />
                    ) : (
                      <ResultsEmpty state={searching ? (loading ? "loading" : "none") : "idle"} />
                    )}
                  </Command.Empty>

                  {!searching && recent.length ? (
                    <Command.Group heading="Recently visited" className={groupClass}>
                      {recent.slice(0, 8).map((r) => (
                        <ResultRow
                          key={r.id}
                          id={r.id}
                          title={r.title}
                          icon={parseIcon(r.icon_json)}
                          kind={r.kind ?? "page"}
                          crumb={crumbFor(
                            r.teamspace_id ? teamspaceNames.get(r.teamspace_id) : undefined,
                            [],
                          )}
                          query=""
                          onOpenChange={onOpenChange}
                          onSelect={() =>
                            openPage({
                              id: r.id,
                              title: r.title ?? "",
                              icon: parseIcon(r.icon_json),
                              kind: r.kind,
                            })
                          }
                        />
                      ))}
                    </Command.Group>
                  ) : null}

                  {searching && local.length ? (
                    <Command.Group heading="Recently visited" className={groupClass}>
                      {local.map((r) => (
                        <ResultRow
                          key={r.id}
                          id={r.id}
                          title={r.title}
                          icon={parseIcon(r.icon_json)}
                          kind={r.kind ?? "page"}
                          crumb={crumbFor(
                            r.teamspace_id ? teamspaceNames.get(r.teamspace_id) : undefined,
                            [],
                          )}
                          query={query}
                          onOpenChange={onOpenChange}
                          onSelect={() =>
                            openPage({
                              id: r.id,
                              title: r.title ?? "",
                              icon: parseIcon(r.icon_json),
                              kind: r.kind,
                            })
                          }
                        />
                      ))}
                      {searchFailed ? (
                        <div className="px-2 py-2">
                          <ErrorNotice compact title="Search failed" onRetry={retrySearch} />
                        </div>
                      ) : null}
                    </Command.Group>
                  ) : null}

                  {grouped.map(([bucket, list]) => (
                    <Command.Group
                      key={bucket}
                      heading={bucket}
                      className={cn(
                        groupClass,
                        "transition-opacity duration-[var(--dur-hover)] ease-[var(--ease-out)]",
                      )}
                      style={{ opacity: searching && loading ? 0.5 : 1 }}
                    >
                      {list.map((hit) => (
                        <ResultRow
                          key={hit.pageId}
                          id={hit.pageId}
                          title={hit.title}
                          icon={hit.icon}
                          kind={hit.kind}
                          crumb={crumbFor(
                            hit.teamspaceId ? teamspaceNames.get(hit.teamspaceId) : undefined,
                            hit.path,
                          )}
                          query={query}
                          snippet={hit.snippet}
                          onOpenChange={onOpenChange}
                          onSelect={() =>
                            openPage({
                              id: hit.pageId,
                              title: hit.title,
                              icon: hit.icon,
                              kind: hit.kind,
                            })
                          }
                        />
                      ))}
                    </Command.Group>
                  ))}

                  {similarHits.length ? (
                    <Command.Group
                      heading="Similar titles"
                      className={cn(
                        groupClass,
                        "transition-opacity duration-[var(--dur-hover)] ease-[var(--ease-out)]",
                      )}
                      style={{ opacity: searching && loading ? 0.5 : 1 }}
                    >
                      {similarHits.map((hit) => (
                        <ResultRow
                          key={hit.pageId}
                          id={hit.pageId}
                          title={hit.title}
                          icon={hit.icon}
                          kind={hit.kind}
                          crumb={crumbFor(
                            hit.teamspaceId ? teamspaceNames.get(hit.teamspaceId) : undefined,
                            hit.path,
                          )}
                          query=""
                          onOpenChange={onOpenChange}
                          onSelect={() =>
                            openPage({
                              id: hit.pageId,
                              title: hit.title,
                              icon: hit.icon,
                              kind: hit.kind,
                            })
                          }
                        />
                      ))}
                    </Command.Group>
                  ) : null}

                  {searching && !searchFailed && !(loading && !hits.length) ? (
                    <>
                      {!hits.length && !local.length && !loading ? (
                        <p className="px-2 pb-1 pt-3 text-[13px] text-[var(--text-secondary)]">
                          No results for “{query.trim()}”
                        </p>
                      ) : null}
                      <Command.Group
                        className={cn(
                          groupClass,
                          (hits.length > 0 || local.length > 0) &&
                            "mt-1 border-t border-[var(--border)] pt-1",
                        )}
                      >
                        <ActionItem
                          id="create-from-query"
                          icon={<Plus size={14} />}
                          title={`Create page “${query.trim()}”`}
                          onSelect={async () => {
                            if (creating.current) return;
                            creating.current = true;
                            const title = query.trim();
                            try {
                              const page = await apiPost<{ id: string }>("/api/pages", {
                                parentType: "workspace_private",
                                parentId: null,
                                title,
                              });
                              markOnboardingStep("page");
                              window.dispatchEvent(new Event("easel:sidebar-refresh"));
                              openPage({ id: page.id, title, icon: null });
                            } catch (e) {
                              creating.current = false;
                              toast((e as Error).message || "Couldn't create the page", {
                                tone: "error",
                              });
                            }
                          }}
                        />
                        {hits.length ? (
                          <ActionItem
                            id="all-results"
                            icon={<Search size={14} />}
                            title="See all results"
                            onSelect={() =>
                              go(
                                `${workspacePath(workspace.slug, "search")}${searchScreenQuery(query, filters)}`,
                              )
                            }
                          />
                        ) : null}
                      </Command.Group>
                    </>
                  ) : null}

                  {!searching ? (
                    <Command.Group
                      heading="Actions"
                      className={cn(
                        groupClass,
                        recent.length > 0 && "mt-1 border-t border-[var(--border)] pt-1",
                      )}
                    >
                      <ActionItem
                        id="new-page"
                        icon={<Plus size={14} />}
                        title="Create a page"
                        onSelect={async () => {
                          if (creating.current) return;
                          creating.current = true;
                          try {
                            const page = await apiPost<{ id: string }>("/api/pages", {
                              parentType: "workspace_private",
                              parentId: null,
                            });
                            markOnboardingStep("page");
                            window.dispatchEvent(new Event("easel:sidebar-refresh"));
                            openPage({ id: page.id, title: "", icon: null });
                          } catch (e) {
                            creating.current = false;
                            toast((e as Error).message || "Could not create the page", {
                              tone: "error",
                            });
                          }
                        }}
                      />
                      <ActionItem
                        id="new-database"
                        icon={<Database size={14} />}
                        title="Create a database"
                        onSelect={async () => {
                          if (creating.current) return;
                          creating.current = true;
                          try {
                            const created = await apiPost<{ databaseId: string }>(
                              "/api/databases",
                              {
                                parentType: "workspace_private",
                                parentId: null,
                                title: "Untitled",
                                layout: "table",
                              },
                            );
                            window.dispatchEvent(new Event("easel:sidebar-refresh"));
                            openPage({
                              id: created.databaseId,
                              title: "Untitled",
                              icon: null,
                              kind: "database",
                            });
                          } catch (e) {
                            creating.current = false;
                            toast((e as Error).message || "Could not create the database", {
                              tone: "error",
                            });
                          }
                        }}
                      />
                      <ActionItem
                        id="theme"
                        icon={isDarkNow ? <Sun size={14} /> : <Moon size={14} />}
                        title={isDarkNow ? "Switch to light mode" : "Switch to dark mode"}
                        onSelect={() => {
                          setTheme(isDarkNow ? "light" : "dark");
                          onOpenChange(false);
                        }}
                      />
                      <ActionItem
                        id="settings"
                        icon={<Settings size={14} />}
                        title="Go to settings"
                        onSelect={() => go(workspacePath(workspace.slug, "settings"))}
                      />
                      <ActionItem
                        id="trash"
                        icon={<Trash2 size={14} />}
                        title="Go to trash"
                        onSelect={() => go(workspacePath(workspace.slug, "trash"))}
                      />
                      <ActionItem
                        id="updates"
                        icon={<Clock size={14} />}
                        title="All updates"
                        onSelect={() => go(workspacePath(workspace.slug, "updates"))}
                      />
                      {isMobile ? null : (
                        <ActionItem
                          id="shortcuts"
                          icon={<Keyboard size={14} />}
                          title="Keyboard shortcuts"
                          onSelect={() => {
                            onOpenChange(false);
                            openShortcutsHelp();
                          }}
                        />
                      )}
                    </Command.Group>
                  ) : null}
                </Command.List>

                {isMobile ? null : (
                  <PreviewPane
                    className="hidden md:flex"
                    seed={seed}
                    cache={previewCache.current}
                    teamspaces={teamspaceNames}
                    blockId={blockId}
                    onBlockChange={(pageId, block) =>
                      setTarget(block ? { pageId, blockId: block } : null)
                    }
                    onOpen={(page, block) => openPage(page, block)}
                    onCopyLink={(id, block) => {
                      navigator.clipboard.writeText(`${location.origin}/${id}${blockHash(block)}`);
                      toast("Link copied");
                    }}
                  />
                )}
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2 text-[11px] text-[var(--text-secondary)] [@media(pointer:coarse)]:hidden">
                <span className="flex items-center gap-3">
                  <Hint keys={["↵"]}>Open</Hint>
                  <Hint keys={[mod(), "↵"]}>Open in new tab</Hint>
                  <Hint keys={["↑", "↓"]}>Navigate</Hint>
                  {isMobile ? null : (
                    <span className="hidden md:flex">
                      <Hint keys={["→"]}>Preview outline</Hint>
                    </span>
                  )}
                </span>
                <Hint keys={["esc"]}>Close</Hint>
              </div>
            </Command>
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const itemClass =
  "flex min-h-[36px] cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1 outline-none data-[selected=true]:bg-[var(--bg-hover)]";

const groupClass =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-secondary)]";

function ResultsEmpty({ state }: { state: "idle" | "loading" | "none" }) {
  if (state === "loading")
    return (
      <div className="flex w-full flex-col gap-1 px-1 py-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-2.5 px-2 py-2">
            <Skeleton className="h-5 w-5 rounded-[6px]" />
            <Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${70 - i * 15}%` }} />
          </div>
        ))}
      </div>
    );
  return (
    <>
      <span
        className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--bg-hover)]"
        aria-hidden
      >
        <Search size={16} />
      </span>
      {state === "none" ? "No results" : "Start typing to search"}
    </>
  );
}

function ResultRow({
  id,
  title,
  icon,
  kind,
  crumb,
  query,
  snippet,
  onSelect,
  onOpenChange,
}: {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
  crumb: string;
  query: string;
  snippet?: string;
  onSelect: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const label = title || "Untitled";
  const titleMatched = useMemo(
    () => !query.trim() || matchParts(label, query).some((part) => part.match),
    [label, query],
  );
  return (
    <PageContextMenu
      page={{ id, title, icon, kind }}
      linksOnly
      shortcuts={{ open: "enter", newTab: "mod+enter" }}
      afterOpen={() => onOpenChange(false)}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        document.querySelector<HTMLInputElement>("[cmdk-input]")?.focus();
      }}
    >
      <Command.Item value={`page:${id}`} onSelect={onSelect} className={itemClass}>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <PageIcon icon={icon} size={20} kind={kind} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <Highlight
              text={label}
              query={query}
              className={cn(
                "min-w-0 max-w-[75%] shrink-0 truncate text-[14px] leading-[20px] text-[var(--text-primary)]",
                !title && "text-[var(--text-tertiary)]",
              )}
            />
            {crumb ? (
              <span className="min-w-0 truncate text-[12px] text-[var(--text-secondary)]">
                — {crumb}
              </span>
            ) : null}
          </span>
          {snippet && !titleMatched ? (
            <span
              className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)] [&_mark]:bg-transparent [&_mark]:font-medium [&_mark]:text-[var(--text-primary)]"
              dangerouslySetInnerHTML={{ __html: snippet }}
            />
          ) : null}
        </span>
      </Command.Item>
    </PageContextMenu>
  );
}

function Hint({ keys, children }: { keys: string[]; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((k) => (
        <span
          key={k}
          className="rounded-[4px] border border-[var(--border)] px-1 py-0.5 text-[10px] leading-none"
        >
          {k}
        </span>
      ))}
      {children}
    </span>
  );
}

function FilterPill({
  children,
  active,
  onClick,
}: { children: React.ReactNode; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!active}
      className={cn(
        // The border is always there, so switching a pill on never changes its size.
        "easel-hover flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[12px]",
        active
          ? "border-transparent bg-[var(--accent-bg)] text-[var(--accent)]"
          : "border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
      )}
    >
      {children}
    </button>
  );
}

function ActivePill({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full border border-transparent bg-[var(--accent-bg)] py-1 pl-2.5 pr-1 text-[12px] text-[var(--accent)]">
      {label}
      <button
        type="button"
        onClick={onClear}
        aria-label={`Remove ${label} filter`}
        className="easel-hover flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--accent-bg)]"
      >
        <X size={10} />
      </button>
    </span>
  );
}

function FilterMenu({
  label,
  icon,
  active,
  onClear,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  active?: string;
  onClear: () => void;
  children: React.ReactNode;
}) {
  if (active) return <ActivePill label={`${label}: ${active}`} onClear={onClear} />;
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className="easel-hover flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          {icon} {label}
        </button>
      </MenuTrigger>
      <MenuContent className="max-h-[320px] w-[240px]">{children}</MenuContent>
    </Menu>
  );
}

function ActionItem({
  id,
  icon,
  title,
  onSelect,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item value={`action:${id}`} onSelect={onSelect} className={itemClass}>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
        {icon}
      </span>
      <span className="text-[13px]">{title}</span>
    </Command.Item>
  );
}
