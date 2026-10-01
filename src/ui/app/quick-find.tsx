"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import type { SearchHit } from "@/server/search";
import { Command } from "cmdk";
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
  Clock,
  Database,
  FileText,
  Link2,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { ErrorNotice } from "../error-boundary";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../menu";
import { PageIcon } from "../page-icon";
import { useToast } from "../toast";
import { type NavIntent, announceNavigation } from "./nav-intent";
import { useTheme, useWorkspace } from "./providers";

type RecentItem = {
  id: string;
  title: string;
  icon_json: string | null;
  kind?: "page" | "database";
};
type Member = { id: string; name: string; avatarUrl: string | null };
type Teamspace = { id: string; name: string };

type Filters = {
  titleOnly: boolean;
  createdBy: Member | null;
  teamspace: Teamspace | null;
  kind: "page" | "database" | null;
  after: { label: string; value: string } | null;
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
  { label: "Past day", value: () => daysAgo(1) },
  { label: "Past week", value: () => daysAgo(7) },
  { label: "Past month", value: () => daysAgo(30) },
  { label: "Past year", value: () => daysAgo(365) },
];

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
  const { theme, setTheme } = useTheme();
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

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setValue("");
    setSearchFailed(false);
    setFilters(emptyFilters);
    apiGet<RecentItem[]>("/api/pages/recent")
      .then((r: any) =>
        setRecent(Array.isArray(r) ? r : ((r as any).recent ?? (r as any).hits ?? [])),
      )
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
          const params = new URLSearchParams({ q: text, limit: "30" });
          if (active.titleOnly) params.set("titleOnly", "1");
          if (active.createdBy) params.set("createdBy", active.createdBy.id);
          if (active.teamspace) params.set("teamspaceId", active.teamspace.id);
          if (active.kind) params.set("types", active.kind);
          if (active.after) params.set("after", active.after.value);
          const res = await apiGet<{ hits: SearchHit[] }>(`/api/search?${params}`);
          if (requestId !== searchRequest.current) return;
          setHits(res.hits);
          setSearchFailed(false);
          setValue(res.hits[0] ? `page:${res.hits[0].pageId}` : "");
        } catch {
          if (requestId !== searchRequest.current) return;
          setHits([]);
          setValue("");
          setSearchFailed(true);
        } finally {
          if (requestId === searchRequest.current) setLoading(false);
        }
      }, 150),
    [],
  );

  useEffect(() => () => search.cancel(), [search]);

  useEffect(() => {
    const requestId = ++searchRequest.current;
    setLoading(!!query.trim());
    setSearchFailed(false);
    search(query, filters, requestId);
  }, [query, filters, search]);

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

  const openPage = useCallback(
    (intent: NavIntent) => {
      announceNavigation(intent);
      go(`/${intent.id}`);
    },
    [go],
  );

  const searching = !!query.trim();
  const selectedPageId = value.startsWith("page:") ? value.slice(5) : null;

  const grouped = useMemo(() => {
    const buckets = new Map<string, SearchHit[]>();
    for (const hit of hits) {
      const key = bucketFor(hit.lastEditedAt);
      const list = buckets.get(key);
      if (list) list.push(hit);
      else buckets.set(key, [hit]);
    }
    return [...buckets.entries()];
  }, [hits]);

  const activeFilterCount =
    (filters.titleOnly ? 1 : 0) +
    (filters.createdBy ? 1 : 0) +
    (filters.teamspace ? 1 : 0) +
    (filters.kind ? 1 : 0) +
    (filters.after ? 1 : 0);

  if (!open) return null;

  return (
    <div
      className="easel-fade fixed inset-0 z-[70] flex items-start justify-center bg-black/50 backdrop-blur-[2px] sm:pt-[6vh]"
      onClick={() => onOpenChange(false)}
    >
      <Command
        label="Quick find"
        shouldFilter={false}
        value={value}
        onValueChange={setValue}
        loop
        className="easel-fade-up flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-primary)] sm:h-auto sm:max-h-[78vh] sm:w-[min(860px,calc(100vw-32px))] sm:rounded-[14px]"
        style={{
          boxShadow: "var(--shadow-popover)",
          paddingTop: "var(--safe-top)",
          paddingBottom: "var(--safe-bottom)",
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onOpenChange(false);
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && selectedPageId) {
            e.preventDefault();
            window.open(`/${selectedPageId}`, "_blank", "noopener");
            onOpenChange(false);
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
          <Search size={18} className="shrink-0 text-[var(--text-tertiary)]" />
          <Command.Input
            autoFocus
            data-bare
            value={query}
            onValueChange={setQuery}
            placeholder={`Search in ${workspace.name}…`}
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          {loading ? (
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">Searching…</span>
          ) : null}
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
            icon={<User size={12} />}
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
            icon={<Database size={12} />}
            active={filters.teamspace?.name}
            onClear={() => setFilters((f) => ({ ...f, teamspace: null }))}
          >
            <MenuLabel>Teamspace</MenuLabel>
            {teamspaces.length ? (
              teamspaces.map((t) => (
                <MenuItem key={t.id} onSelect={() => setFilters((f) => ({ ...f, teamspace: t }))}>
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
                className="easel-hover flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
              >
                <Plus size={12} /> Filter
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
                      after: { label: range.label, value: range.value() },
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
              className="easel-hover ml-auto rounded-[6px] px-2 py-1 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              onClick={() => setFilters(emptyFilters)}
            >
              Reset
            </button>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1">
          <Command.List className="easel-scroll min-w-0 flex-1 overflow-y-auto p-2">
            <Command.Empty className="px-3 py-10 text-center text-[13px] text-[var(--text-tertiary)]">
              {searchFailed ? (
                <ErrorNotice compact title="Search failed" onRetry={retrySearch} />
              ) : searching ? (
                "No results found"
              ) : (
                "Start typing to search"
              )}
            </Command.Empty>

            {!searching && recent.length ? (
              <Command.Group
                heading="Recently visited"
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
              >
                {recent.slice(0, 8).map((r) => (
                  <Command.Item
                    key={r.id}
                    value={`page:${r.id}`}
                    onSelect={() =>
                      openPage({
                        id: r.id,
                        title: r.title ?? "",
                        icon: r.icon_json ? JSON.parse(r.icon_json) : null,
                        kind: r.kind,
                      })
                    }
                    className={itemClass}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <PageIcon icon={r.icon_json ? JSON.parse(r.icon_json) : null} size={16} />
                    </span>
                    <span className="truncate text-[13px]">{r.title || "Untitled"}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {grouped.map(([bucket, list]) => (
              <Command.Group
                key={bucket}
                heading={bucket}
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
              >
                {list.map((hit) => (
                  <Command.Item
                    key={hit.pageId}
                    value={`page:${hit.pageId}`}
                    onSelect={() =>
                      openPage({
                        id: hit.pageId,
                        title: hit.title,
                        icon: hit.icon,
                        kind: hit.kind,
                      })
                    }
                    className={itemClass}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <PageIcon icon={hit.icon} size={16} kind={hit.kind} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-1.5">
                        <span className="truncate text-[13px] font-medium">
                          {hit.title || "Untitled"}
                        </span>
                        {hit.path.length ? (
                          <span className="truncate text-[11px] text-[var(--text-tertiary)]">
                            {hit.path.map((p) => p.title).join(" / ")}
                          </span>
                        ) : null}
                      </span>
                      {hit.snippet ? (
                        <span
                          className="mt-0.5 block truncate text-[12px] text-[var(--text-tertiary)] [&_mark]:bg-transparent [&_mark]:font-medium [&_mark]:text-[var(--text-primary)]"
                          dangerouslySetInnerHTML={{ __html: hit.snippet }}
                        />
                      ) : null}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}

            {!searching ? (
              <Command.Group
                heading="Actions"
                className="mt-1 border-t border-[var(--border)] pt-2 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
              >
                <ActionItem
                  id="new-page"
                  icon={<Plus size={14} />}
                  title="Create a page"
                  onSelect={async () => {
                    try {
                      const page = await apiPost<{ id: string }>("/api/pages", {
                        parentType: "workspace_private",
                        parentId: null,
                      });
                      window.dispatchEvent(new Event("easel:sidebar-refresh"));
                      openPage({ id: page.id, title: "", icon: null });
                    } catch (e) {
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
                    try {
                      const created = await apiPost<{ databaseId: string }>("/api/databases", {
                        parentType: "workspace_private",
                        parentId: null,
                        title: "Untitled",
                        layout: "table",
                      });
                      window.dispatchEvent(new Event("easel:sidebar-refresh"));
                      openPage({
                        id: created.databaseId,
                        title: "Untitled",
                        icon: null,
                        kind: "database",
                      });
                    } catch (e) {
                      toast((e as Error).message || "Could not create the database", {
                        tone: "error",
                      });
                    }
                  }}
                />
                <ActionItem
                  id="theme"
                  icon={theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
                  title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                  onSelect={() => {
                    setTheme(theme === "dark" ? "light" : "dark");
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
              </Command.Group>
            ) : null}
          </Command.List>

          <PreviewPane
            pageId={selectedPageId}
            onOpen={(data) =>
              openPage({ id: data.id, title: data.title, icon: data.icon, kind: data.kind })
            }
            onCopyLink={(id) => {
              navigator.clipboard.writeText(`${location.origin}/${id}`);
              toast("Link copied");
            }}
          />
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2 text-[11px] text-[var(--text-tertiary)]">
          <span className="flex items-center gap-3">
            <Hint keys={["↵"]}>Open</Hint>
            <Hint keys={["⌘", "↵"]}>Open in new tab</Hint>
            <Hint keys={["↑", "↓"]}>Navigate</Hint>
          </span>
          <Hint keys={["esc"]}>Close</Hint>
        </div>
      </Command>
    </div>
  );
}

const itemClass =
  "flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 outline-none data-[selected=true]:bg-[var(--bg-hover)]";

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
      className={cn(
        "easel-hover flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px]",
        active
          ? "bg-[var(--accent-bg)] text-[var(--accent)]"
          : "border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
      )}
    >
      {children}
    </button>
  );
}

function ActivePill({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-bg)] py-1 pl-2.5 pr-1 text-[12px] text-[var(--accent)]">
      {label}
      <button
        type="button"
        onClick={onClear}
        aria-label={`Remove ${label} filter`}
        className="easel-hover flex h-4 w-4 items-center justify-center rounded-full hover:bg-[rgba(35,131,226,0.2)]"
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

type PreviewData = {
  id: string;
  title: string;
  icon: any;
  kind: "page" | "database";
  lastEditedAt: string | null;
  path: { id: string; title: string }[];
  lines: { text: string; level: number }[];
};

const previewCache = new Map<string, PreviewData>();

function blockLines(blocks: any[], limit = 40): { text: string; level: number }[] {
  const out: { text: string; level: number }[] = [];
  const inline = (content: any): string => {
    if (!content) return "";
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map(inline).join("");
    if (content.type === "text") return content.text ?? "";
    if (content.type === "link") return inline(content.content);
    if (content.props?.label) return String(content.props.label);
    return "";
  };
  const walk = (list: any[]) => {
    for (const block of list ?? []) {
      if (out.length >= limit) return;
      const text = inline(block.content).trim();
      const level =
        block.type === "heading" || block.type === "toggleHeading"
          ? Number(block.props?.level ?? 1)
          : 0;
      if (text) out.push({ text, level });
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

function PreviewPane({
  pageId,
  onOpen,
  onCopyLink,
}: {
  pageId: string | null;
  onOpen: (page: PreviewData) => void;
  onCopyLink: (id: string) => void;
}) {
  const [loaded, setLoaded] = useState<PreviewData | null>(
    pageId ? (previewCache.get(pageId) ?? null) : null,
  );
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const token = ++requestRef.current;
    setFailed(false);
    if (!pageId) {
      setLoaded(null);
      setLoading(false);
      return;
    }
    if (previewCache.has(pageId)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      Promise.all([
        apiGet<{ page: any }>(`/api/pages/${pageId}`).catch(() => null),
        apiGet<{ blocks: any[] }>(`/api/pages/${pageId}/document`).catch(() => null),
        apiGet<{ ancestors: { id: string; title: string }[] }>(
          `/api/pages/${pageId}/breadcrumbs`,
        ).catch(() => null),
      ]).then(([meta, doc, crumbs]) => {
        if (token !== requestRef.current) return;
        setLoading(false);
        const page = meta?.page;
        if (!page) {
          setLoaded(null);
          setFailed(true);
          return;
        }
        const next: PreviewData = {
          id: pageId,
          title: page.title ?? "Untitled",
          icon: page.iconJson ?? null,
          kind: (page.kind as "page" | "database") ?? "page",
          lastEditedAt: page.lastEditedAt ?? null,
          path: crumbs?.ancestors ?? [],
          lines: blockLines(doc?.blocks ?? []),
        };
        if (doc && crumbs) previewCache.set(pageId, next);
        setLoaded(next);
      });
    }, 120);
    return () => {
      clearTimeout(timer);
    };
  }, [pageId, attempt]);

  const data =
    (pageId ? previewCache.get(pageId) : undefined) ??
    (loaded && loaded.id === pageId ? loaded : null);

  return (
    <div className="hidden w-[340px] shrink-0 flex-col border-l border-[var(--border)] lg:flex">
      {!pageId ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-[12px] text-[var(--text-tertiary)]">
          Select a result to preview it
        </div>
      ) : failed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[12px] text-[var(--text-tertiary)]">
          Could not load the preview
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="easel-hover rounded-[6px] px-2 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="flex flex-col gap-2 p-4">
          <div className="easel-skeleton h-5 w-2/3" />
          <div className="easel-skeleton h-3 w-full" />
          <div className="easel-skeleton h-3 w-5/6" />
          <div className="easel-skeleton h-3 w-4/6" />
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 border-b border-[var(--border)] px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-tertiary)]">
              {data.path.length ? data.path.map((p) => p.title || "Untitled").join(" / ") : "—"}
            </span>
            <button
              type="button"
              onClick={() => onCopyLink(data.id)}
              aria-label="Copy link"
              className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
            >
              <Link2 size={13} />
            </button>
            <button
              type="button"
              onClick={() => onOpen(data)}
              aria-label="Open page"
              className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
            >
              <ArrowUpRight size={13} />
            </button>
          </div>

          <div className="easel-scroll flex-1 overflow-y-auto px-4 py-4">
            <PageIcon icon={data.icon} size={36} kind={data.kind} />
            <h3 className="mt-2 text-[20px] font-bold leading-tight">{data.title || "Untitled"}</h3>
            {data.lastEditedAt ? (
              <div className="mt-1 flex items-center gap-1 text-[11px] text-[var(--text-tertiary)]">
                <Clock size={11} /> Edited {relativeTime(data.lastEditedAt)}
              </div>
            ) : null}

            <div className="mt-4 flex flex-col gap-1.5">
              {data.lines.length ? (
                data.lines.slice(0, 24).map((line, i) => (
                  <p
                    key={`${i}-${line.text.slice(0, 12)}`}
                    className={cn(
                      "text-[12px] leading-[18px] text-[var(--text-secondary)]",
                      line.level === 1 && "text-[14px] font-semibold text-[var(--text-primary)]",
                      line.level === 2 && "text-[13px] font-semibold text-[var(--text-primary)]",
                      line.level === 3 && "font-semibold text-[var(--text-primary)]",
                    )}
                  >
                    {line.text}
                  </p>
                ))
              ) : (
                <p className="flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
                  <CheckSquare size={12} />
                  {loading ? "Loading preview…" : "This page is empty"}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
