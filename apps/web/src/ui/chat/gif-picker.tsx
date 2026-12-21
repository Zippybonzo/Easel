"use client";

import { gifHostAllowed, gifToken, splitGifs } from "@/lib/chat/format";
import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import { readStorage, writeStorage } from "@/lib/storage";
import { useWorkspace } from "@/ui/app/providers";
import { Search, Star } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { gifSrc } from "./body";

/**
 * The composer's GIF picker. Search runs on the server (`/api/chat/gifs`), which holds the
 * provider's key; every picture, previews included, comes through Easel's proxy. Picking one
 * sends it straight away as its own message, as on Discord. Favourites live in this browser,
 * per workspace.
 */

type Provider = "giphy" | "tenor";
type Gif = {
  id: string;
  url: string;
  preview: string;
  width: number;
  height: number;
  title: string;
};
type GifPage = { provider: Provider | null; results: Gif[]; next: string | null };

const DEBOUNCE_MS = 250;
const MAX_FAVOURITES = 48;
const GAP = 6;

/** Trending GIFs from a moment ago, so reopening the picker draws them at once. */
const TRENDING_KEPT_MS = 5 * 60_000;
let trending: { page: GifPage; at: number } | null = null;

// ----- Favourites -----------------------------------------------------------------------------

type Favourite = { token: string; preview: string };

const favouritesKey = (workspaceId: string) => `easel:chat:gif-favourites:${workspaceId}`;

function readFavourites(workspaceId: string): Gif[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readStorage(favouritesKey(workspaceId)) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: Gif[] = [];
  for (const entry of raw as Partial<Favourite>[]) {
    if (typeof entry?.token !== "string" || typeof entry.preview !== "string") continue;
    // What's in storage is only trusted as far as a message body would be.
    const gif = splitGifs(entry.token).gifs[0];
    if (!gif || !gifHostAllowed(gif.url) || !gifHostAllowed(entry.preview)) continue;
    out.push({ id: `fav:${gif.url}`, ...gif, preview: entry.preview, title: "Favourite GIF" });
  }
  return out;
}

function writeFavourites(workspaceId: string, list: Gif[]) {
  const stored: Favourite[] = list
    .slice(0, MAX_FAVOURITES)
    .map((g) => ({ token: gifToken(g), preview: g.preview }));
  writeStorage(favouritesKey(workspaceId), JSON.stringify(stored));
}

function useFavourites() {
  const { workspace } = useWorkspace();
  const [list, setList] = useState<Gif[]>(() => readFavourites(workspace.id));
  useEffect(() => setList(readFavourites(workspace.id)), [workspace.id]);
  const toggle = useCallback(
    (gif: Gif) => {
      setList((prev) => {
        const next = prev.some((f) => f.url === gif.url)
          ? prev.filter((f) => f.url !== gif.url)
          : [{ ...gif, id: `fav:${gif.url}` }, ...prev];
        writeFavourites(workspace.id, next);
        return next;
      });
    },
    [workspace.id],
  );
  return { list, toggle, has: (gif: Gif) => list.some((f) => f.url === gif.url) };
}

// ----- Layout ---------------------------------------------------------------------------------

type Section = { key: string; label: string | null; items: Gif[] };
type Placed = { gif: Gif; section: string; col: 0 | 1; top: number; bottom: number };

/**
 * Two columns, each tile going to the shorter one, measured in column widths so it needs no
 * DOM. The same positions drive the arrow keys.
 */
function place(sections: Section[]): { placed: Placed[]; columns: Map<string, Placed[][]> } {
  const placed: Placed[] = [];
  const columns = new Map<string, Placed[][]>();
  let offset = 0;
  for (const section of sections) {
    const heights: [number, number] = [0, 0];
    const cols: Placed[][] = [[], []];
    for (const gif of section.items) {
      const col: 0 | 1 = heights[0] <= heights[1] ? 0 : 1;
      const h = gif.height / gif.width;
      const at = { gif, section: section.key, col, top: offset + heights[col], bottom: 0 };
      at.bottom = at.top + h;
      heights[col] += h + 0.04;
      cols[col].push(at);
      placed.push(at);
    }
    columns.set(section.key, cols);
    offset += Math.max(heights[0], heights[1]) + 0.3;
  }
  return { placed, columns };
}

function step(placed: Placed[], from: number, key: string): number {
  if (!placed.length) return -1;
  if (from < 0) return key === "ArrowDown" || key === "ArrowRight" ? 0 : -1;
  const here = placed[from]!;
  const mid = (here.top + here.bottom) / 2;
  const candidates = placed
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => {
      if (i === from) return false;
      if (key === "ArrowDown") return p.col === here.col && p.top > here.top;
      if (key === "ArrowUp") return p.col === here.col && p.top < here.top;
      return p.col === (key === "ArrowRight" ? 1 : 0) && here.col !== p.col;
    });
  if (!candidates.length) return key === "ArrowUp" && here.top === 0 ? -1 : from;
  const distance = ({ p }: { p: Placed }) =>
    key === "ArrowDown"
      ? p.top - here.top
      : key === "ArrowUp"
        ? here.top - p.top
        : Math.abs((p.top + p.bottom) / 2 - mid);
  return candidates.reduce((best, c) => (distance(c) < distance(best) ? c : best)).i;
}

// ----- Picker ---------------------------------------------------------------------------------

export function GifPicker({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  /** Called with the message body to send: a GIF token. */
  onPick: (token: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label="GIFs">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className="easel-chat-composer-btn"
            aria-label="Send a GIF"
          >
            <span className="easel-chat-gif-pill" aria-hidden>
              GIF
            </span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        side="top"
        className="easel-chat-gif-picker w-[384px] p-0"
        style={{ height: 460, overflow: "hidden" }}
      >
        {open ? (
          <GifPanel
            onPick={(gif) => {
              setOpen(false);
              onPick(gifToken(gif));
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function GifPanel({ onPick }: { onPick: (gif: Gif) => void }) {
  const favourites = useFavourites();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<GifPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const request = useRef(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input]);

  const load = useCallback(async (q: string, next: string | null) => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q });
      if (next) params.set("next", next);
      const res = await apiGet<GifPage>(`/api/chat/gifs?${params}`);
      if (id !== request.current) return;
      if (!q && !next && res.provider) trending = { page: res, at: Date.now() };
      setPage((prev) =>
        next && prev
          ? {
              ...res,
              // Pages can overlap when a provider's ranking shifts between requests.
              results: [
                ...prev.results,
                ...res.results.filter((r) => !prev.results.some((p) => p.id === r.id)),
              ],
            }
          : res,
      );
    } catch (e) {
      if (id !== request.current) return;
      setError(e instanceof ApiError ? e.message : "GIFs couldn’t be loaded");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setActive(-1);
    scroller.current?.scrollTo({ top: 0 });
    if (!query && trending && Date.now() - trending.at < TRENDING_KEPT_MS) {
      request.current++;
      setPage(trending.page);
      setLoading(false);
      setError(null);
      return;
    }
    setPage(null);
    void load(query, null);
  }, [query, load]);

  const next = page?.next ?? null;
  // Load more as the end of the grid scrolls into view.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next || loading || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void load(query, next);
      },
      { root: scroller.current, rootMargin: "240px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [next, loading, error, query, load]);

  const provider = page?.provider ?? null;
  const unconfigured = !!page && provider === null;
  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    if (!query && favourites.list.length)
      out.push({ key: "fav", label: "Favourites", items: favourites.list });
    if (page?.results.length)
      out.push({
        key: "results",
        label: query ? null : out.length ? "Trending" : null,
        items: page.results,
      });
    return out;
  }, [query, favourites.list, page]);
  const { placed, columns } = useMemo(() => place(sections), [sections]);
  const activeGif = placed[active]?.gif ?? null;
  const optionId = (p: Placed) => `easel-gif-${p.section}-${p.gif.id}`;

  useEffect(() => {
    const p = placed[active];
    if (p) document.getElementById(optionId(p))?.scrollIntoView({ block: "nearest" });
  }, [active, placed]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const arrows = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"];
    // Left and right move the caret until a GIF is picked out with the down arrow.
    if (arrows.includes(e.key) && (active >= 0 || e.key === "ArrowDown")) {
      e.preventDefault();
      setActive((i) => step(placed, i, e.key));
      return;
    }
    if (e.key === "Enter" && activeGif) {
      e.preventDefault();
      onPick(activeGif);
    }
  };

  const showEmpty = !loading && !error && !placed.length;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] p-2">
        <div className="easel-chat-gif-search">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            data-bare
            autoFocus
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
            placeholder={
              provider === "tenor"
                ? "Search Tenor"
                : provider === "giphy"
                  ? "Search GIPHY"
                  : "Search GIFs"
            }
            aria-label="Search GIFs"
            role="combobox"
            aria-expanded
            aria-controls="easel-gif-grid"
            aria-activedescendant={placed[active] ? optionId(placed[active]!) : undefined}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
      </div>
      <div
        ref={scroller}
        id="easel-gif-grid"
        role="listbox"
        aria-label="GIFs"
        className="easel-scroll min-h-0 flex-1 overflow-y-auto p-2"
      >
        {sections.map((section) => {
          const cols = columns.get(section.key) ?? [[], []];
          return (
            <div key={section.key} className="mb-2">
              {section.label ? <div className="easel-chat-gif-head">{section.label}</div> : null}
              <div className="flex items-start" style={{ gap: GAP }}>
                {cols.map((col, c) => (
                  <div key={c} className="flex min-w-0 flex-1 flex-col" style={{ gap: GAP }}>
                    {col.map((p) => (
                      <GifTile
                        key={p.gif.id}
                        id={optionId(p)}
                        gif={p.gif}
                        active={p === placed[active]}
                        starred={favourites.has(p.gif)}
                        onPick={() => onPick(p.gif)}
                        onStar={() => favourites.toggle(p.gif)}
                        onHover={() => setActive(placed.indexOf(p))}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {loading && !page?.results.length ? <Skeleton /> : null}
        {error ? (
          <div className="easel-chat-gif-empty">
            <p>{error}</p>
            <button
              type="button"
              className="easel-chat-gif-retry"
              onClick={() => void load(query, page?.next ?? null)}
            >
              Try again
            </button>
          </div>
        ) : null}
        {showEmpty ? (
          <div className="easel-chat-gif-empty">
            {unconfigured ? (
              <>
                <p className="font-medium text-[var(--text-primary)]">GIF search isn’t set up</p>
                <p>
                  A server admin can turn it on by setting <code>GIPHY_API_KEY</code> or{" "}
                  <code>TENOR_API_KEY</code>.
                </p>
              </>
            ) : query ? (
              <p>No GIFs for “{query}”</p>
            ) : page ? (
              <p>Nothing here yet</p>
            ) : null}
          </div>
        ) : null}
        <div ref={sentinel} aria-hidden className="h-px" />
        {loading && page?.results.length ? (
          <div className="py-2 text-center text-[12px] text-[var(--text-tertiary)]">Loading…</div>
        ) : null}
      </div>
      {provider ? (
        <div className="easel-chat-gif-foot">
          {provider === "giphy" ? "Powered by GIPHY" : "Via Tenor"}
        </div>
      ) : null}
    </div>
  );
}

function GifTile({
  id,
  gif,
  active,
  starred,
  onPick,
  onStar,
  onHover,
}: {
  id: string;
  gif: Gif;
  active: boolean;
  starred: boolean;
  onPick: () => void;
  onStar: () => void;
  onHover: () => void;
}) {
  return (
    // Focus stays in the search box (aria-activedescendant); a tile is picked by click or Enter.
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-label={gif.title}
      className={cn("easel-chat-gif-tile", active && "is-active")}
      style={{ aspectRatio: `${gif.width} / ${gif.height}` }}
      onClick={onPick}
      onMouseEnter={onHover}
    >
      <img src={gifSrc(gif.preview)} alt="" loading="lazy" decoding="async" draggable={false} />
      <button
        type="button"
        tabIndex={-1}
        className={cn("easel-chat-gif-star", starred && "is-on")}
        aria-label={starred ? "Remove from favourites" : "Add to favourites"}
        title={starred ? "Remove from favourites" : "Add to favourites"}
        onClick={(e) => {
          e.stopPropagation();
          onStar();
        }}
      >
        <Star size={14} className={cn(starred && "fill-current")} />
      </button>
    </div>
  );
}

function Skeleton() {
  const heights = [90, 130, 110, 80, 120, 100];
  return (
    <div className="flex items-start" style={{ gap: GAP }} aria-hidden>
      {[0, 1].map((c) => (
        <div key={c} className="flex flex-1 flex-col" style={{ gap: GAP }}>
          {heights
            .filter((_, i) => i % 2 === c)
            .map((h, i) => (
              <div key={i} className="easel-chat-gif-tile is-loading" style={{ height: h }} />
            ))}
        </div>
      ))}
    </div>
  );
}
