"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import { pageTitleText } from "@/lib/page-title";
import { Lock, Search } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent } from "../dialog";
import { PageIcon } from "../page-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import {
  type MoveDestination,
  destinationKey,
  forgetDestination,
  offeredDestinations,
  rememberDestination,
  useMoveRecents,
} from "./move-recents";
import {
  type MadeMove,
  type MoveParent,
  announceMoves,
  requestMove,
  sameParent,
  undoMoves,
} from "./move-undo";
import { useOptionalWorkspace } from "./providers";
import { TeamspaceTile } from "./teamspace-tile";

type Target = MoveDestination;
type Option = {
  target: Target;
  group: "recent" | "nearby" | "frequent" | "suggested" | "pages";
};

const GROUP_LABELS: Record<Option["group"], string> = {
  recent: "Recent",
  nearby: "Nearby",
  frequent: "Visited often",
  suggested: "Teamspaces",
  pages: "Pages",
};

type Places = { context: Target[]; frequent: Target[] };
const NO_PLACES: Places = { context: [], frequent: [] };

/** The page open in this tab, from its address (`/<page id>…`). */
function openPageId(): string | null {
  if (typeof location === "undefined") return null;
  return /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname)?.[1] ?? null;
}

const parentOf = (target: Target): MoveParent => ({
  parentType:
    target.kind === "private"
      ? "workspace_private"
      : target.kind === "teamspace"
        ? "teamspace"
        : "page",
  parentId: target.id,
});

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
  const router = useRouter();
  const workspaceId = useOptionalWorkspace()?.workspace.id ?? "";
  const remembered = useMoveRecents(workspaceId);
  const [query, setQuery] = useState("");
  const [teamspaces, setTeamspaces] = useState<Target[] | null>(null);
  const [hits, setHits] = useState<Target[]>([]);
  // Where the person is working and the pages they visit most (asked for on open).
  const [places, setPlaces] = useState<Places | null>(null);
  // Where the page is now, so the remembered destinations leave it out. Until it is known (one
  // page) they wait, so Enter can't land on a move to where the page already is.
  const [current, setCurrent] = useState<{ known: boolean; parent: MoveParent | null }>({
    known: false,
    parent: null,
  });
  const [active, setActive] = useState(0);
  const listId = useId();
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
    setTeamspaces(null);
    apiGet<{
      teamspaces: {
        id: string;
        name: string;
        icon?: string | null;
        icon_json?: any;
        iconJson?: any;
      }[];
    }>("/api/teamspaces")
      .then((r) =>
        setTeamspaces(
          (r.teamspaces ?? []).map((t) => ({
            kind: "teamspace" as const,
            id: t.id,
            title: t.name,
            // A teamspace's icon is its own string (an emoji or icon id), drawn by TeamspaceTile.
            icon: t.icon ?? t.iconJson ?? t.icon_json ?? null,
          })),
        ),
      )
      .catch(() => setTeamspaces([]));
  }, [open]);

  useEffect(() => {
    if (!open || !ids.length) return;
    let live = true;
    setPlaces(null);
    const here = openPageId();
    apiGet<Places>(
      `/api/move-places?ids=${encodeURIComponent(ids.join(","))}${here ? `&here=${here}` : ""}`,
    )
      .then((r) => {
        if (live) setPlaces({ context: r.context ?? [], frequent: r.frequent ?? [] });
      })
      .catch(() => {
        if (live) setPlaces(NO_PLACES);
      });
    return () => {
      live = false;
    };
  }, [open, key]);

  useEffect(() => {
    if (!open) return;
    if (ids.length !== 1) {
      setCurrent({ known: true, parent: null });
      return;
    }
    let live = true;
    setCurrent({ known: false, parent: null });
    apiGet<{ page: { parentType: MoveParent["parentType"]; parentId: string | null } }>(
      `/api/pages/${ids[0]}`,
    )
      .then((r) => {
        if (live)
          setCurrent({
            known: true,
            parent: { parentType: r.page.parentType, parentId: r.page.parentId },
          });
      })
      .catch(() => {
        if (live) setCurrent({ known: true, parent: null });
      });
    return () => {
      live = false;
    };
  }, [open, key]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{
        // `firstLine` names an untitled page (or ancestor) once search sends it.
        hits: {
          pageId: string;
          title: string;
          firstLine?: string;
          icon: any;
          path: { title: string; firstLine?: string }[];
        }[];
      }>(`/api/search?q=${encodeURIComponent(q)}&limit=12&titleOnly=1&types=page&typos=1`)
        .then((r) => {
          if (live)
            setHits(
              r.hits
                .filter((h) => !ids.includes(h.pageId))
                .map((h) => ({
                  kind: "page" as const,
                  id: h.pageId,
                  title: pageTitleText(h.title, h.firstLine),
                  icon: h.icon,
                  path: h.path.map((p) => pageTitleText(p.title, p.firstLine, 40)).join(" / "),
                })),
            );
        })
        .catch(() => {
          if (live) setHits([]);
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, key]);

  const recents = useMemo(
    () => (current.known ? offeredDestinations(remembered, current.parent, ids) : []),
    [remembered, current, ids],
  );

  const options = useMemo<Option[]>(() => {
    // Where the page already is isn't a move, in a search either.
    if (query.trim())
      return offeredDestinations(hits, current.parent, ids).map((target) => ({
        target,
        group: "pages" as const,
      }));
    // Until the page's place and the teamspaces are known there is nothing true to offer: the
    // list showed "Private pages" for a page already there, and Enter would have taken it.
    if (!current.known || !teamspaces || !places) return [];
    // In order: where you last moved things, where you are working, where you go most, then
    // every teamspace and Private. Each place once, and never where the page already is.
    const seen = new Set<string>();
    const fresh = (list: Target[], group: Option["group"]): Option[] =>
      offeredDestinations(list, current.parent, ids)
        .filter((target) => {
          const k = destinationKey(target);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .map((target) => ({ target, group }));
    return [
      ...fresh(recents, "recent"),
      ...fresh(places.context, "nearby"),
      ...fresh(places.frequent, "frequent"),
      ...fresh(
        [...teamspaces, { kind: "private", id: null, title: "Private pages", icon: null }],
        "suggested",
      ),
    ];
  }, [query, hits, teamspaces, places, recents, current, ids]);

  // The newest remembered destination is highlighted when it arrives, so Enter repeats it.
  const firstRecent = recents[0] ? destinationKey(recents[0]) : null;
  useEffect(() => {
    if (firstRecent && !query.trim()) setActive(0);
  }, [firstRecent]);

  // The list shrinks as results change; keep the highlight on a row that exists.
  useEffect(() => {
    setActive((i) => (i >= options.length ? Math.max(0, options.length - 1) : i));
  }, [options.length]);

  const move = async (target: Target) => {
    if (busy) return;
    const destination = parentOf(target);
    if (current.parent && ids.length === 1 && sameParent(destination, current.parent)) {
      toast(`Already in ${target.kind === "private" ? "Private" : target.title}`);
      onOpenChange(false);
      return;
    }
    setBusy(true);
    const made: MadeMove[] = [];
    try {
      for (const id of ids) {
        const result = await requestMove(id, destination);
        made.push({ id, from: result.from, to: destination });
      }
      rememberDestination(workspaceId, target);
      announceMoves(made, () => router.refresh());
      const name = target.kind === "private" ? "Private" : target.title;
      const undo = async () => {
        try {
          await undoMoves(made);
        } catch (error) {
          toast(
            error instanceof Error && error.message
              ? error.message
              : made.length > 1
                ? "Couldn’t move the pages back"
                : "Couldn’t move the page back",
            { tone: "error" },
          );
        }
        announceMoves(made, () => router.refresh());
        // The caller reloads what it shows (a database's rows), now with them back.
        onMoved?.(made.map((m) => m.id));
      };
      toast(made.length > 1 ? `Moved ${made.length} pages to ${name}` : `Moved to ${name}`, {
        action: { label: "Undo", onClick: () => void undo() },
      });
      onOpenChange(false);
    } catch (error) {
      if (made.length) announceMoves(made, () => router.refresh());
      // A destination that is gone or closed to you now is not worth offering again.
      if (
        error instanceof ApiError &&
        (error.details as { destination?: boolean } | undefined)?.destination
      )
        forgetDestination(workspaceId, target);
      toast(
        error instanceof Error && error.message
          ? error.message
          : ids.length > 1
            ? "Couldn’t move the pages"
            : "Couldn’t move the page",
        { tone: "error" },
      );
    } finally {
      if (made.length) onMoved?.(made.map((m) => m.id));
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
                void move(options[active]!.target);
              }
            }}
            placeholder={ids.length > 1 ? `Move ${ids.length} pages to…` : "Move page to…"}
            aria-label={ids.length > 1 ? `Move ${ids.length} pages to` : "Move page to"}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${listId}-list`}
            aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div
          ref={listRef}
          id={`${listId}-list`}
          role="listbox"
          aria-label="Destinations"
          aria-busy={busy || undefined}
          className={cn(
            "easel-scroll max-h-[320px] overflow-y-auto p-1 transition-opacity",
            busy && "opacity-60",
          )}
        >
          {options.map(({ target: option, group }, index) => (
            <Fragment key={`${group}:${destinationKey(option)}`}>
              {index === 0 || options[index - 1]!.group !== group ? (
                <div
                  aria-hidden
                  className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  {GROUP_LABELS[group]}
                </div>
              ) : null}
              <button
                type="button"
                role="option"
                id={`${listId}-${index}`}
                aria-selected={index === active}
                tabIndex={-1}
                data-index={index}
                disabled={busy}
                onMouseEnter={() => setActive(index)}
                onClick={() => void move(option)}
                className={cn(
                  "easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] active:bg-[var(--bg-active)]",
                  index === active && "bg-[var(--bg-hover)]",
                )}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                  {option.kind === "private" ? (
                    <Lock size={15} className="text-[var(--text-secondary)]" aria-hidden />
                  ) : option.kind === "teamspace" ? (
                    // The teamspace's own tile, as in the sidebar, not a page's document icon.
                    <TeamspaceTile
                      name={option.title}
                      icon={typeof option.icon === "string" ? option.icon : null}
                      size={18}
                    />
                  ) : (
                    <PageIcon icon={option.icon as any} size={16} />
                  )}
                </span>
                <span className="min-w-0 truncate">{option.title}</span>
                {option.kind === "page" && option.path ? (
                  <span className="ml-auto max-w-[50%] shrink-0 truncate pl-3 text-[12px] text-[var(--text-tertiary)]">
                    {option.path}
                  </span>
                ) : null}
                {index === active && group === "recent" && index === 0 ? (
                  <span
                    aria-hidden
                    className={cn(
                      "shrink-0 pl-3 text-[12px] text-[var(--text-secondary)] [@media(pointer:coarse)]:hidden",
                      !(option.kind === "page" && option.path) && "ml-auto",
                    )}
                  >
                    ↵
                  </span>
                ) : null}
              </button>
            </Fragment>
          ))}
          {!query.trim() && (!current.known || !teamspaces || !places) ? (
            <div aria-hidden className="flex flex-col gap-1 px-2 py-1.5">
              {["46%", "34%", "40%"].map((width) => (
                <div key={width} className="flex h-[26px] items-center gap-2">
                  <Skeleton className="h-4 w-4 shrink-0" radius={4} />
                  <Skeleton className="h-[12px]" style={{ width }} />
                </div>
              ))}
            </div>
          ) : null}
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
