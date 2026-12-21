"use client";

import { roomLabel } from "@/lib/chat/format";
import {
  CHAT_SEARCH_WHEN,
  type ChatSearchKind,
  type ChatSearchScope,
  type ChatSearchSort,
  type ChatSearchWhen,
  whenToAfter,
} from "@/lib/chat/search";
import type { ChatDirectory, ChatPerson, ChatRoomSummary, ChatSearchHit } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { isId } from "@/lib/ids";
import { useWorkspace } from "@/ui/app/providers";
import { PageChrome } from "@/ui/app/shell";
import { Button } from "@/ui/button";
import { Hash, Search, X } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { RoomIcon } from "./bits";
import { useChatRouter } from "./chat-router";
import { Empty, ListSkeleton, MessageCard, Snippet, recall, remember } from "./panels";
import { useChat } from "./store";

const PAGE = 25;
const ANY = "any";

type Filters = {
  q: string;
  scope: ChatSearchScope;
  kind: ChatSearchKind | typeof ANY;
  room: string;
  from: string;
  when: ChatSearchWhen;
  sort: ChatSearchSort;
};

/** The search as it sits in the address bar, so it can be shared, reloaded and gone back to. */
function readFilters(params: URLSearchParams): Filters {
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const value = params.get(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  };
  const room = params.get("in") ?? "";
  const from = params.get("from") ?? "";
  return {
    q: params.get("q") ?? "",
    scope: pick("scope", ["all", "joined"] as const, "all"),
    kind: pick("kind", [ANY, "channels", "people"] as const, ANY),
    room: isId(room) ? room : ANY,
    from: from && from.length <= 64 ? from : ANY,
    when: pick(
      "when",
      CHAT_SEARCH_WHEN.map((w) => w.value),
      "any",
    ),
    sort: pick("sort", ["new", "best"] as const, "new"),
  };
}

function writeFilters(f: Filters): string {
  const params = new URLSearchParams();
  if (f.q.trim()) params.set("q", f.q.trim());
  if (f.scope !== "all") params.set("scope", f.scope);
  if (f.kind !== ANY) params.set("kind", f.kind);
  if (f.room !== ANY) params.set("in", f.room);
  if (f.from !== ANY) params.set("from", f.from);
  if (f.when !== "any") params.set("when", f.when);
  if (f.sort !== "new") params.set("sort", f.sort);
  const s = params.toString();
  return s ? `?${s}` : "";
}

/**
 * Easel Chat's full search (`/chat/search`), like Slack's: every conversation you can read,
 * public channels you haven't joined included, or only your own; narrowed by kind, place,
 * person and time; newest or best match first.
 */
export function ChatSearchScreen() {
  const chat = useChat();
  const { user, workspace } = useWorkspace();
  const router = useChatRouter();
  const params = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() => readFilters(new URLSearchParams(params)));
  const [hits, setHits] = useState<ChatSearchHit[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const browseKey = `browse:${workspace.id}:${user.id}`;
  const [channels, setChannels] = useState<ChatRoomSummary[]>(
    () => recall<ChatRoomSummary[]>(browseKey) ?? [],
  );
  const typed = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    document.title = `Search · Easel Chat · ${workspace.name}`;
  }, [workspace.name]);
  useEffect(() => {
    chat
      .loadPeople()
      .then(setPeople)
      .catch(() => {});
    apiGet<{ channels: ChatRoomSummary[] }>("/api/chat/browse")
      .then((res) => setChannels(remember(browseKey, res.channels)))
      .catch(() => {});
  }, []);

  const set = (patch: Partial<Filters>) => setFilters((prev) => ({ ...prev, ...patch }));

  // Keep the address bar in step without a navigation (Next keeps useSearchParams in sync).
  useEffect(() => {
    const next = `${chat.href()}/search${writeFilters(filters)}`;
    if (next !== `${window.location.pathname}${window.location.search}`)
      window.history.replaceState(window.history.state, "", next);
  }, [filters]);

  const request = (offset: number) => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (filters.q.trim()) p.set("q", filters.q.trim());
    if (filters.scope === "joined") p.set("scope", "joined");
    if (filters.kind !== ANY) p.set("kind", filters.kind);
    if (filters.room !== ANY) p.set("room", filters.room);
    if (filters.from !== ANY) p.set("from", filters.from);
    const after = whenToAfter(filters.when);
    if (after) p.set("after", after);
    if (filters.sort === "best") p.set("sort", "best");
    if (offset) p.set("offset", String(offset));
    return apiGet<{ hits: ChatSearchHit[]; more: boolean } & ChatDirectory>(
      `/api/chat/search?${p}`,
    );
  };

  const searching = !!filters.q.trim() || filters.from !== ANY;
  useEffect(() => {
    const mine = ++seq.current;
    if (!searching) {
      setHits(null);
      setMore(false);
      setBusy(false);
      return;
    }
    setBusy(true);
    setFailed(false);
    // Only typing is worth waiting out; picking a filter searches at once.
    const wait = filters.q && filters.q !== typed.current ? 140 : 0;
    const timer = setTimeout(() => {
      typed.current = filters.q;
      request(0)
        .then((res) => {
          if (mine !== seq.current) return;
          chat.learn(res);
          setHits(res.hits);
          setMore(res.more);
        })
        .catch(() => {
          if (mine !== seq.current) return;
          setHits([]);
          setMore(false);
          setFailed(true);
        })
        .finally(() => mine === seq.current && setBusy(false));
    }, wait);
    return () => clearTimeout(timer);
  }, [filters]);

  const loadMore = () => {
    if (!hits || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    request(hits.length)
      .then((res) => {
        if (mine !== seq.current) return;
        chat.learn(res);
        const seen = new Set(hits.map((h) => h.message.id));
        setHits([...hits, ...res.hits.filter((h) => !seen.has(h.message.id))]);
        setMore(res.more);
      })
      .catch(() => setMore(false))
      .finally(() => setLoadingMore(false));
  };

  // Places to look in: your conversations, plus every channel you could read when searching
  // everything.
  const places = useMemo(() => {
    const byId = new Map<string, ChatRoomSummary>();
    for (const r of chat.rooms ?? []) byId.set(r.id, r);
    if (filters.scope === "all") for (const c of channels) if (!byId.has(c.id)) byId.set(c.id, c);
    const list = [...byId.values()].filter(
      (r) =>
        filters.kind === ANY ||
        (filters.kind === "channels" ? r.kind === "channel" : r.kind !== "channel"),
    );
    return list.sort(
      (a, b) =>
        Number(b.kind === "channel") - Number(a.kind === "channel") ||
        chat.label(a).localeCompare(chat.label(b)),
    );
  }, [chat.rooms, channels, filters.scope, filters.kind]);
  const placeOptions = [
    { value: ANY, label: "Any conversation" },
    ...places.map((r) => ({
      value: r.id,
      label: chat.label(r),
      icon: <RoomIcon room={r} size={14} />,
    })),
  ];
  // A place picked earlier that this scope or kind no longer covers stops narrowing.
  useEffect(() => {
    if (filters.room !== ANY && chat.rooms && !places.some((r) => r.id === filters.room))
      set({ room: ANY });
  }, [places]);

  const personOptions = [
    { value: ANY, label: "Anyone" },
    { value: user.id, label: "You" },
    ...people
      .filter((p) => p.id !== user.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ value: p.id, label: p.name })),
  ];
  const narrowed =
    filters.kind !== ANY || filters.room !== ANY || filters.from !== ANY || filters.when !== "any";

  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "chat", title: "Easel Chat", href: chat.href() },
          { id: "chat-search", title: "Search", href: `${chat.href()}/search` },
        ]}
        meta={null}
      />
      <div className="easel-scroll h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-8 sm:px-10 sm:pt-10">
          <header className="flex flex-col gap-3">
            <h1 className="text-[24px] font-semibold leading-[1.2] tracking-[-0.01em]">
              Search Easel Chat
            </h1>
            <label className="easel-chat-search easel-chat-search-lg">
              <Search size={17} className="shrink-0 text-[var(--text-tertiary)]" />
              <input
                ref={inputRef}
                autoFocus
                value={filters.q}
                onChange={(e) => set({ q: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && filters.q) {
                    e.preventDefault();
                    set({ q: "" });
                  }
                }}
                placeholder={
                  filters.scope === "all"
                    ? "Search every channel and conversation you can see"
                    : "Search your conversations"
                }
                aria-label="Search messages"
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[var(--text-tertiary)]"
              />
              {busy ? <span className="easel-chat-spinner" aria-hidden /> : null}
              {filters.q ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    set({ q: "" });
                    inputRef.current?.focus();
                  }}
                  className="easel-hover flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                >
                  <X size={14} />
                </button>
              ) : null}
            </label>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div
                role="radiogroup"
                aria-label="Where to search"
                className="flex gap-0.5 rounded-[8px] bg-[var(--bg-hover)] p-0.5"
              >
                {(
                  [
                    ["all", "All channels"],
                    ["joined", "Your conversations"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={filters.scope === value}
                    onClick={() => set({ scope: value })}
                    className={cn("easel-chat-seg px-3", filters.scope === value && "is-on")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Select
                  aria-label="Kind of conversation"
                  value={filters.kind}
                  onValueChange={(v) => set({ kind: v as Filters["kind"] })}
                  options={[
                    { value: ANY, label: "Everything" },
                    { value: "channels", label: "Channels" },
                    { value: "people", label: "Direct messages" },
                  ]}
                  className={cn("easel-chat-filter", filters.kind !== ANY && "is-set")}
                />
                <Select
                  aria-label="In"
                  value={filters.room}
                  onValueChange={(v) => set({ room: v })}
                  options={placeOptions}
                  className={cn(
                    "easel-chat-filter max-w-[220px]",
                    filters.room !== ANY && "is-set",
                  )}
                />
                <Select
                  aria-label="From"
                  value={filters.from}
                  onValueChange={(v) => set({ from: v })}
                  options={
                    filters.from !== ANY && !personOptions.some((o) => o.value === filters.from)
                      ? [...personOptions, { value: filters.from, label: "Someone" }]
                      : personOptions
                  }
                  className={cn(
                    "easel-chat-filter max-w-[200px]",
                    filters.from !== ANY && "is-set",
                  )}
                />
                <Select
                  aria-label="When"
                  value={filters.when}
                  onValueChange={(v) => set({ when: v as ChatSearchWhen })}
                  options={CHAT_SEARCH_WHEN.map((w) => ({ value: w.value, label: w.label }))}
                  className={cn("easel-chat-filter", filters.when !== "any" && "is-set")}
                />
                {narrowed ? (
                  <button
                    type="button"
                    onClick={() => set({ kind: ANY, room: ANY, from: ANY, when: "any" })}
                    className="easel-hover h-7 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            </div>
          </header>

          <section className="mt-6" aria-live="polite" aria-busy={busy}>
            {!searching ? (
              <Empty icon={<Search size={20} />} title="Find any message">
                {filters.scope === "all"
                  ? "Searches every channel you can open, including public channels you haven’t joined, plus your direct messages and groups."
                  : "Searches only the channels, groups and direct messages you’re in."}{" "}
                Words match from their start, so “deplo” finds “deploy”. Pick someone under From to
                see everything they wrote.
              </Empty>
            ) : hits === null || (busy && !hits.length) ? (
              <ListSkeleton />
            ) : !hits.length ? (
              <Empty
                icon={<Search size={20} />}
                title={failed ? "Search didn’t work" : "No messages found"}
              >
                {failed
                  ? "Search failed. Try again."
                  : filters.scope === "joined"
                    ? "Try fewer words, or search all channels."
                    : narrowed
                      ? "Try fewer words or clear the filters."
                      : "Try fewer or different words."}
                {!failed && filters.scope === "joined" ? (
                  <span className="mt-3 block">
                    <Button variant="outline" size="sm" onClick={() => set({ scope: "all" })}>
                      Search all channels
                    </Button>
                  </span>
                ) : null}
              </Empty>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between gap-2 px-1">
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    {more
                      ? `${hits.length}+ messages`
                      : `${hits.length} ${hits.length === 1 ? "message" : "messages"}`}
                  </span>
                  <Select
                    aria-label="Sort"
                    value={filters.sort}
                    onValueChange={(v) => set({ sort: v as ChatSearchSort })}
                    options={[
                      { value: "new", label: "Newest first" },
                      { value: "best", label: "Best match" },
                    ]}
                    className="text-[13px] text-[var(--text-secondary)]"
                  />
                </div>
                {/* Dims only if the answer is slow, so typing doesn't flicker. */}
                <div
                  className={cn(
                    "flex flex-col gap-1 transition-opacity",
                    busy && "opacity-60 delay-300",
                  )}
                >
                  {hits.map((hit) => (
                    <MessageCard
                      key={hit.message.id}
                      authorId={hit.message.authorId}
                      agentId={hit.message.agentId}
                      at={hit.message.createdAt}
                      me={user.id}
                      onClick={() => router.push(chat.href(hit.room.id, hit.message.id))}
                      context={<HitPlace hit={hit} />}
                    >
                      <Snippet text={hit.snippet} />
                    </MessageCard>
                  ))}
                </div>
                {more ? (
                  <div className="mt-3 flex justify-center">
                    <Button variant="outline" onClick={loadMore} loading={loadingMore}>
                      Show more
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function HitPlace({ hit }: { hit: ChatSearchHit }) {
  const chat = useChat();
  return (
    <span className="flex min-w-0 items-center gap-1 truncate text-[11px] text-[var(--text-tertiary)]">
      {hit.room.kind === "channel" ? <Hash size={10} className="shrink-0" /> : null}
      <span className="truncate">
        {hit.room.kind === "channel"
          ? hit.room.name
          : hit.room.kind === "dm"
            ? "Direct message"
            : roomLabel({ ...hit.room, members: chat.room(hit.room.id)?.members ?? [] })}
      </span>
      {hit.room.kind === "channel" && hit.room.joined === false ? (
        <span className="easel-chat-badge is-muted">Not joined</span>
      ) : null}
    </span>
  );
}
