"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { Lock, Search } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent } from "../dialog";
import { PageIcon } from "../page-icon";
import { useToast } from "../toast";

type Target =
  | { kind: "teamspace"; id: string; title: string; icon: any }
  | { kind: "private"; id: null; title: string; icon: null }
  | { kind: "page"; id: string; title: string; icon: any; path: string };

export function MoveToDialog({
  pageId,
  pageIds,
  open,
  onOpenChange,
  onMoved,
}: {
  pageId?: string;
  /** Move several pages at once, such as the rows selected in a database. */
  pageIds?: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved?: (ids: string[]) => void;
}) {
  const ids = useMemo(() => pageIds ?? (pageId ? [pageId] : []), [pageIds, pageId]);
  const key = ids.join(",");
  const [query, setQuery] = useState("");
  const [teamspaces, setTeamspaces] = useState<Target[]>([]);
  const [hits, setHits] = useState<Target[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    apiGet<{ teamspaces: { id: string; name: string; icon_json?: any; iconJson?: any }[] }>(
      "/api/teamspaces",
    )
      .then((r) =>
        setTeamspaces(
          (r.teamspaces ?? []).map((t) => ({
            kind: "teamspace" as const,
            id: t.id,
            title: t.name,
            icon: t.iconJson ?? t.icon_json ?? null,
          })),
        ),
      )
      .catch(() => setTeamspaces([]));
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      apiGet<{
        hits: { pageId: string; title: string; icon: any; path: { title: string }[] }[];
      }>(`/api/search?q=${encodeURIComponent(q)}&limit=12&titleOnly=1&types=page`)
        .then((r) =>
          setHits(
            r.hits
              .filter((h) => !ids.includes(h.pageId))
              .map((h) => ({
                kind: "page" as const,
                id: h.pageId,
                title: h.title || "Untitled",
                icon: h.icon,
                path: h.path.map((p) => p.title || "Untitled").join(" / "),
              })),
          ),
        )
        .catch(() => setHits([]));
    }, 120);
    return () => clearTimeout(timer);
  }, [query, key]);

  const options = useMemo<Target[]>(() => {
    if (query.trim()) return hits;
    return [...teamspaces, { kind: "private", id: null, title: "Private pages", icon: null }];
  }, [query, hits, teamspaces]);

  const move = async (target: Target) => {
    if (busy) return;
    setBusy(true);
    const moved: string[] = [];
    try {
      for (const id of ids) {
        await apiPost(`/api/pages/${id}/move`, {
          parentType:
            target.kind === "private"
              ? "workspace_private"
              : target.kind === "teamspace"
                ? "teamspace"
                : "page",
          parentId: target.id,
        });
        moved.push(id);
      }
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(
        ids.length > 1
          ? `Moved ${ids.length} pages to ${target.title}`
          : `Moved to ${target.title}`,
      );
      onOpenChange(false);
    } catch (error) {
      if (moved.length) window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(
        error instanceof Error && error.message
          ? error.message
          : ids.length > 1
            ? "Couldn't move the pages"
            : "Couldn't move the page",
        { tone: "error" },
      );
    } finally {
      if (moved.length) onMoved?.(moved);
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        maxWidth={420}
        hideClose
        className="p-0"
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogPrimitive.Title className="sr-only">
          {ids.length > 1 ? `Move ${ids.length} pages` : "Move page"}
        </DialogPrimitive.Title>
        <div className="flex h-11 items-center gap-2 border-b border-[var(--border)] px-3">
          <Search size={16} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
          <input
            ref={inputRef}
            data-bare
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(options.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && options[active]) {
                e.preventDefault();
                void move(options[active]!);
              }
            }}
            placeholder={ids.length > 1 ? `Move ${ids.length} pages to…` : "Move page to…"}
            aria-label={ids.length > 1 ? `Move ${ids.length} pages to` : "Move page to"}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div
          ref={listRef}
          aria-busy={busy || undefined}
          className={cn(
            "easel-scroll max-h-[320px] overflow-y-auto p-1 transition-opacity",
            busy && "opacity-60",
          )}
        >
          <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
            {query.trim() ? "Pages" : "Suggested"}
          </div>
          {options.map((option, index) => (
            <button
              key={`${option.kind}:${option.id ?? "private"}`}
              type="button"
              data-index={index}
              disabled={busy}
              onMouseEnter={() => setActive(index)}
              onClick={() => void move(option)}
              className={cn(
                "easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] active:bg-[var(--bg-active)]",
                index === active && "bg-[var(--bg-hover)]",
              )}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                {option.kind === "private" ? (
                  <Lock size={15} className="text-[var(--text-secondary)]" aria-hidden />
                ) : (
                  <PageIcon icon={option.icon} size={16} />
                )}
              </span>
              <span className="min-w-0 truncate">{option.title}</span>
              {option.kind === "page" && option.path ? (
                <span className="ml-auto max-w-[50%] shrink-0 truncate pl-3 text-[12px] text-[var(--text-tertiary)]">
                  {option.path}
                </span>
              ) : null}
            </button>
          ))}
          {query.trim() && !options.length ? (
            <div className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
              No pages match “{query.trim()}”
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
