"use client";

import { debounce } from "@/lib/debounce";
import { apiGet, apiPost } from "@/lib/fetcher";
import type { SearchHit } from "@/server/search";
import { Command } from "cmdk";
import {
  ArrowUpRight,
  Clock,
  ExternalLink,
  FileText,
  Link2,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Table2,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageIcon } from "../page-icon";
import { useTheme } from "./providers";

type RecentItem = { id: string; title: string; icon_json: string | null };

export function QuickFind({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [titleOnly, setTitleOnly] = useState(false);
  const [createdBy, setCreatedBy] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setSelectedId(null);
    apiGet<RecentItem[]>("/api/pages/recent")
      .then((r: any) =>
        setRecent(Array.isArray(r) ? r : ((r as any).recent ?? (r as any).hits ?? [])),
      )
      .catch(() => {});
  }, [open]);

  const search = useMemo(
    () =>
      debounce(async (value: string, filters: { titleOnly: boolean; createdBy: string }) => {
        if (!value.trim()) {
          setHits([]);
          setLoading(false);
          return;
        }
        try {
          const params = new URLSearchParams({
            q: value,
            limit: "20",
            ...(filters.titleOnly ? { titleOnly: "1" } : {}),
            ...(filters.createdBy ? { createdBy: filters.createdBy } : {}),
          });
          const res = await apiGet<{ hits: SearchHit[] }>(`/api/search?${params}`);
          setHits(res.hits);
          setSelectedId(res.hits[0]?.pageId ?? null);
        } finally {
          setLoading(false);
        }
      }, 150),
    [],
  );

  useEffect(() => {
    setLoading(!!query.trim());
    search(query, { titleOnly, createdBy });
  }, [query, titleOnly, createdBy, search]);

  const go = useCallback(
    (path: string) => {
      onOpenChange(false);
      router.push(path);
    },
    [onOpenChange, router],
  );

  const selectedHit = hits.find((h) => h.pageId === selectedId) ?? hits[0] ?? null;

  const recentFiltered = !query.trim() ? recent : [];
  const displayHits = query.trim() ? hits : [];

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/50 pt-[6vh] backdrop-blur-[2px] easel-fade"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="flex max-h-[78vh] w-[min(860px,calc(100vw-32px))] flex-col overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--bg-primary)] easel-fade-up"
        style={{ boxShadow: "0 16px 48px rgba(0,0,0,0.5)" }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onOpenChange(false);
        }}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
          <Search size={18} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search or ask a question in WikiOasis..."
            className="flex-1 bg-transparent text-[14px] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          <span className="flex items-center gap-1.5 text-[var(--text-quaternary)]">
            <span className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-[var(--border)] text-[11px]">
              ⧉
            </span>
            <span className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-[var(--border)] text-[11px]">
              ◯
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2">
          <FilterPill active={titleOnly} onClick={() => setTitleOnly((v) => !v)}>
            <span className="text-[11px]">Aa</span> Title only
          </FilterPill>
          <FilterPill onClick={() => {}}>Created by</FilterPill>
          <FilterPill onClick={() => {}}>In</FilterPill>
          <button
            type="button"
            className="flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus size={12} /> Filter
          </button>
          {loading ? (
            <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">Searching…</span>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <Command
              label="Quick find"
              shouldFilter={false}
              className="flex flex-1 flex-col overflow-hidden"
            >
              <Command.List className="flex-1 overflow-y-auto easel-scroll p-2">
                <Command.Empty className="px-3 py-10 text-center text-[13px] text-[var(--text-tertiary)]">
                  No results found
                </Command.Empty>

                {recentFiltered.length ? (
                  <div className="mb-2">
                    <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-[var(--text-tertiary)]">
                      Yesterday
                    </div>
                    {recentFiltered.slice(0, 8).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => go(`/${r.id}`)}
                        onMouseEnter={() => setSelectedId(r.id)}
                        className="flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      >
                        <PageIcon icon={r.icon_json ? JSON.parse(r.icon_json) : null} size={16} />
                        <span className="truncate text-[13px]">{r.title || "Untitled"}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {displayHits.length ? (
                  <div>
                    <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-[var(--text-tertiary)]">
                      Yesterday
                    </div>
                    {displayHits.map((hit) => (
                      <Command.Item
                        key={hit.pageId}
                        value={`${hit.title} ${hit.path.map((p) => p.title).join(" ")}`}
                        onSelect={() => go(`/${hit.pageId}`)}
                        onMouseMove={() => setSelectedId(hit.pageId)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-[6px] px-2 py-1.5 aria-selected:bg-[var(--bg-hover)] data-[selected=true]:bg-[var(--bg-hover)]"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <PageIcon icon={hit.icon} size={16} kind={hit.kind} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-1">
                            <span className="truncate text-[13px] font-medium">{hit.title}</span>
                            {hit.path.length ? (
                              <span className="truncate text-[11px] text-[var(--text-tertiary)]">
                                — {hit.path.map((p) => p.title).join(" / ")}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </Command.Item>
                    ))}
                  </div>
                ) : null}

                {!query.trim() ? (
                  <div className="mt-1 border-t border-[var(--border)] pt-2">
                    <Item
                      icon={<Plus size={14} />}
                      title="Create a page"
                      onSelect={async () => {
                        const page = await apiPost<{ id: string }>("/api/pages", {
                          parentType: "workspace_private",
                          parentId: null,
                        });
                        window.dispatchEvent(new Event("easel:sidebar-refresh"));
                        go(`/${page.id}`);
                      }}
                    />
                    <Item
                      icon={<Table2 size={14} />}
                      title="Create a database"
                      onSelect={async () => {
                        const page = await apiPost<{ databaseId: string }>("/api/databases", {
                          parentType: "workspace_private",
                          parentId: null,
                          title: "Untitled",
                        });
                        window.dispatchEvent(new Event("easel:sidebar-refresh"));
                        go(`/${page.databaseId}`);
                      }}
                    />
                    <Item
                      icon={theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
                      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                      onSelect={() => {
                        setTheme(theme === "dark" ? "light" : "dark");
                        onOpenChange(false);
                      }}
                    />
                    <Item
                      icon={<Settings size={14} />}
                      title="Go to settings"
                      onSelect={() => go("/settings")}
                    />
                    <Item
                      icon={<Trash2 size={14} />}
                      title="Go to trash"
                      onSelect={() => go("/trash")}
                    />
                    <Item
                      icon={<Clock size={14} />}
                      title="All updates"
                      onSelect={() => go("/updates")}
                    />
                  </div>
                ) : null}
              </Command.List>
            </Command>
          </div>

          <div className="hidden w-[320px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--bg-primary)] p-4 md:flex">
            {selectedHit ? (
              <>
                <div className="mb-3 flex justify-end gap-1">
                  <button
                    type="button"
                    className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-[var(--border)] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Link2 size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => go(`/${selectedHit.pageId}`)}
                    className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-[var(--border)] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ArrowUpRight size={13} />
                  </button>
                </div>
                <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#e03e3e] text-white">
                  <Plus size={20} />
                </div>
                <div className="mb-1 text-[11px] text-[var(--text-tertiary)]">
                  {`${selectedHit.path.length ? `${selectedHit.path.map((p) => p.title).join(" / ")} / ` : ""}${selectedHit.title}`}
                </div>
                <h3 className="mb-4 text-[16px] font-semibold leading-tight">
                  {selectedHit.title}
                </h3>

                <div className="space-y-4 overflow-y-auto easel-scroll">
                  <div>
                    <div className="mb-1 text-[12px] font-semibold">Request overview</div>
                    <p
                      className="text-[12px] leading-relaxed text-[var(--text-secondary)]"
                      dangerouslySetInnerHTML={{
                        __html: selectedHit.snippet || "Describe the request and key requirements",
                      }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 text-[12px] font-semibold">Tasks</div>
                    <p className="mb-2 text-[11px] text-[var(--text-tertiary)]">
                      Add tasks that are required to complete this request
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {["Task 1", "Task 2", "Task 3"].map((t) => (
                        <label
                          key={t}
                          className="flex items-center gap-2 rounded-[4px] px-1 py-0.5 hover:bg-[var(--bg-hover)]"
                        >
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded-[3px] border border-[var(--border-strong)]"
                          />
                          <span className="text-[12px]">{t}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-2 text-[12px] font-semibold">Supporting docs</div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2 py-2">
                        <FileText size={14} className="text-[var(--text-tertiary)]" />
                        <span className="text-[12px]">PDF</span>
                      </div>
                      <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2 py-2">
                        <span className="flex h-4 w-4 items-center justify-center rounded-[3px] bg-white text-[8px]">
                          G
                        </span>
                        <span className="text-[12px]">Google Drive</span>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center px-4 text-center text-[12px] text-[var(--text-tertiary)]">
                Select a page to preview
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2 text-[11px] text-[var(--text-tertiary)]">
          <span className="flex items-center gap-1.5">
            <span className="rounded-[4px] border border-[var(--border)] px-1 py-0.5 text-[10px] leading-none">
              ⌘
            </span>
            <span className="rounded-[4px] border border-[var(--border)] px-1 py-0.5 text-[10px] leading-none">
              ↩
            </span>
            Open in new tab
          </span>
          <span className="flex items-center gap-1">
            <SlidersHorizontal size={12} />
          </span>
        </div>
      </div>
    </div>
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
      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] transition-colors ${active ? "bg-[var(--bg-active)] text-[var(--text-primary)]" : "border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
    >
      {children}
    </button>
  );
}

function SlidersHorizontal({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d="M3 6h18M3 12h18M3 18h18" />
    </svg>
  );
}

function Item({
  icon,
  title,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={title}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2.5 rounded-[4px] px-2 py-1.5 aria-selected:bg-[var(--bg-hover)] data-[selected=true]:bg-[var(--bg-hover)]"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
        {icon}
      </span>
      <span className="text-[13px]">{title}</span>
    </Command.Item>
  );
}
