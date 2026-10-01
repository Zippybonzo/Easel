"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { Lock, Search } from "lucide-react";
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
  open,
  onOpenChange,
}: {
  pageId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [teamspaces, setTeamspaces] = useState<Target[]>([]);
  const [hits, setHits] = useState<Target[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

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
              .filter((h) => h.pageId !== pageId)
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
  }, [query, pageId]);

  const options = useMemo<Target[]>(() => {
    if (query.trim()) return hits;
    return [...teamspaces, { kind: "private", id: null, title: "Private pages", icon: null }];
  }, [query, hits, teamspaces]);

  const move = async (target: Target) => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPost(`/api/pages/${pageId}/move`, {
        parentType:
          target.kind === "private"
            ? "workspace_private"
            : target.kind === "teamspace"
              ? "teamspace"
              : "page",
        parentId: target.id,
      });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(`Moved to ${target.title}`);
      onOpenChange(false);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Couldn't move the page");
    } finally {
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
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          <Search size={15} className="shrink-0 text-[var(--text-tertiary)]" />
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
            placeholder="Move page to…"
            aria-label="Move page to"
            className="w-full bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div className="easel-scroll max-h-[320px] overflow-y-auto p-1">
          <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            {query.trim() ? "Pages" : "Suggested"}
          </div>
          {options.map((option, index) => (
            <button
              key={`${option.kind}:${option.id ?? "private"}`}
              type="button"
              disabled={busy}
              onMouseEnter={() => setActive(index)}
              onClick={() => void move(option)}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px]",
                index === active && "bg-[var(--bg-hover)]",
              )}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                {option.kind === "private" ? (
                  <Lock size={15} className="text-[var(--text-secondary)]" />
                ) : (
                  <PageIcon icon={option.icon} size={16} />
                )}
              </span>
              <span className="truncate">{option.title}</span>
              {option.kind === "page" && option.path ? (
                <span className="ml-auto truncate pl-3 text-[12px] text-[var(--text-tertiary)]">
                  {option.path}
                </span>
              ) : null}
            </button>
          ))}
          {query.trim() && !options.length ? (
            <div className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">No pages found</div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
