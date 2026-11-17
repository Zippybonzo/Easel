"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { MessageSquare, MoreHorizontal, Pencil, Search, Trash2, X } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar } from "../agent-avatar";
import { HubList, HubRow, HubSection } from "../hub/kit";
import { AiMark } from "../mark";
import {
  announceThreadsChanged,
  liveThreadIds,
  onThreadsChanged,
  subscribeLive,
} from "./conversation-store";

/**
 * The person's conversations: search, open, rename and delete. Threads an agent started are
 * marked with the agent and an unread dot.
 */

export type ThreadRow = {
  id: string;
  title: string;
  agentId: string | null;
  kind: string;
  lastMessageAt: string;
  unread: number;
};

const AGENTS_TTL = 60_000;
let agentNames: {
  at: number;
  value: Promise<Map<string, { name: string; icon: string | null }>>;
} | null = null;
function loadAgentNames() {
  if (agentNames && Date.now() - agentNames.at < AGENTS_TTL) return agentNames.value;
  const value = apiGet<{ agents?: { id: string; name: string; icon: string | null }[] }>(
    "/api/ai/agents",
  )
    .then((r) => new Map((r.agents ?? []).map((a) => [a.id, { name: a.name, icon: a.icon }])))
    .catch(() => new Map());
  agentNames = { at: Date.now(), value };
  return value;
}

/** Whole calendar days between `iso` and `now` (rounded, so a clock change doesn't skew it). */
const daysAgo = (iso: string, now: Date) =>
  Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000,
  );

export type ThreadDay = "Today" | "Yesterday" | "Past week" | "Older";

/** The heading a conversation sits under, the same in the panel, the hub and quick find. */
export function threadDay(iso: string, now = new Date()): ThreadDay {
  const days = daysAgo(iso, now);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Past week" : "Older";
}

/**
 * When, beside a conversation: the time today (in the reader's own clock, so never a bare
 * “2:53”), the weekday this week, the date before that. Under a day heading, yesterday's
 * rows give their time too, since the heading already says which day.
 */
export function relativeDay(iso: string, grouped = false): string {
  const then = new Date(iso);
  const days = daysAgo(iso, new Date());
  if (days <= 0 || (grouped && days === 1))
    return then.toLocaleTimeString(undefined, { timeStyle: "short" });
  if (days === 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString(undefined, { weekday: "short" });
  return then.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function useThreads(query: string, limit = 30) {
  const [threads, setThreads] = useState<ThreadRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [names, setNames] = useState<Map<string, { name: string; icon: string | null }>>(new Map());
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const params = new URLSearchParams({ limit: String(limit) });
      if (query.trim()) params.set("q", query.trim());
      const res = await apiGet<{ threads: ThreadRow[] }>(`/api/ai/threads?${params}`);
      if (mine !== seq.current) return;
      setThreads(res.threads);
      setFailed(false);
      if (res.threads.some((t) => t.agentId)) setNames(await loadAgentNames());
    } catch {
      if (mine === seq.current) setFailed(true);
    }
  }, [query, limit]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), query ? 150 : 0);
    return () => clearTimeout(timer);
  }, [load, query]);
  useEffect(() => onThreadsChanged(() => void load()), [load]);
  // A background run or a watcher writes to a conversation with nobody here to say so. Coming
  // back to the tab, or the workspace hearing about a new notification (which is how an agent
  // reaching out announces itself), refreshes the order and the unread dots.
  const { unreadCount } = useWorkspace();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void load();
  }, [unreadCount, load]);
  useEffect(() => {
    let last = Date.now();
    const onBack = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5_000) return;
      last = Date.now();
      void load();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [load]);
  return { threads, failed, names, reload: load, setThreads };
}

/** Today, yesterday, the past week, and everything older: how Notion groups recents. */
export function groupThreads(
  threads: ThreadRow[],
  now = new Date(),
): { label: ThreadDay; items: ThreadRow[] }[] {
  const labels: ThreadDay[] = ["Today", "Yesterday", "Past week", "Older"];
  const groups = labels.map((label) => ({ label, items: [] as ThreadRow[] }));
  for (const thread of threads)
    groups[labels.indexOf(threadDay(thread.lastMessageAt, now))]?.items.push(thread);
  return groups.filter((g) => g.items.length);
}

type Names = Map<string, { name: string; icon: string | null }>;

/** Rename and delete, with the optimistic updates and the toasts when they fail. */
function useThreadActions(
  reload: () => Promise<void>,
  setThreads: ReturnType<typeof useThreads>["setThreads"],
) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const confirm = useConfirm();
  const { toast } = useToast();

  const rename = async (thread: ThreadRow) => {
    const title = draft.trim();
    setRenaming(null);
    if (!title || title === thread.title) return;
    setThreads((list) => list?.map((t) => (t.id === thread.id ? { ...t, title } : t)) ?? null);
    try {
      await apiPatch(`/api/ai/threads/${thread.id}`, { title });
      announceThreadsChanged();
    } catch {
      toast("Couldn’t rename that conversation", { tone: "error" });
      void reload();
    }
  };

  const remove = async (thread: ThreadRow) => {
    const ok = await confirm({
      title: "Delete this conversation?",
      description: "It’s removed for good. Pages it made stay where they are.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setThreads((list) => list?.filter((t) => t.id !== thread.id) ?? null);
    try {
      await apiDelete(`/api/ai/threads/${thread.id}`);
      announceThreadsChanged();
    } catch {
      toast("Couldn’t delete that conversation", { tone: "error" });
      void reload();
    }
  };

  const startRename = (thread: ThreadRow, title: string) => {
    setDraft(title);
    setRenaming(thread.id);
  };
  return { renaming, setRenaming, draft, setDraft, rename, remove, startRename };
}

type Actions = ReturnType<typeof useThreadActions>;

function RenameInput({
  thread,
  actions,
  className,
}: { thread: ThreadRow; actions: Actions; className?: string }) {
  return (
    <input
      autoFocus
      value={actions.draft}
      onChange={(e) => actions.setDraft(e.target.value)}
      onBlur={() => void actions.rename(thread)}
      onKeyDown={(e) => {
        if (e.key === "Enter") void actions.rename(thread);
        if (e.key === "Escape") {
          e.stopPropagation();
          actions.setRenaming(null);
        }
      }}
      aria-label="Conversation title"
      className={cn(
        "h-8 rounded-[6px] bg-[var(--bg-primary)] px-2 text-[14px] outline-none shadow-[var(--shadow-focus)] [@media(pointer:coarse)]:text-[16px]",
        className,
      )}
    />
  );
}

function ThreadMenu({
  thread,
  title,
  actions,
  className,
}: { thread: ThreadRow; title: string; actions: Actions; className?: string }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`More options for ${title}`}
          className={cn(
            "easel-tap-target flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:opacity-100",
            className,
          )}
        >
          <MoreHorizontal size={14} />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[180px]">
        <MenuItem icon={<Pencil size={15} />} onSelect={() => actions.startRename(thread, title)}>
          Rename
        </MenuItem>
        <MenuItem
          icon={<Trash2 size={15} />}
          destructive
          onSelect={() => void actions.remove(thread)}
        >
          Delete
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

const threadTitle = (thread: ThreadRow, names: Names) => {
  const agent = thread.agentId ? names.get(thread.agentId) : null;
  // “Untitled”, as an untitled page is: “New chat” is the button beside this list.
  return thread.title || (agent ? `Messages from ${agent.name}` : "Untitled chat");
};

type ListProps = {
  activeId?: string | null;
  onOpen: (thread: ThreadRow) => void;
  compact?: boolean;
  limit?: number;
  searchable?: boolean;
  emptyHint?: string;
};

export function ThreadList({
  layout = "panel",
  ...props
}: ListProps & {
  /** "page" is the hub's Recent section: grouped by day, search behind an icon. */
  layout?: "panel" | "page";
}) {
  return layout === "page" ? <RecentThreads {...props} /> : <PanelThreads {...props} />;
}

/** The hub's “Recent”: grouped rows like a page's recents, search folded into the header. */
function RecentThreads({ activeId, onOpen, limit = 30, searchable = true, emptyHint }: ListProps) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const { threads, failed, names, reload, setThreads } = useThreads(query, limit);
  const actions = useThreadActions(reload, setThreads);
  const working = useSyncExternalStore(subscribeLive, liveThreadIds, liveThreadIds);
  const groups = groupThreads(threads ?? []);

  const closeSearch = () => {
    setQuery("");
    setSearching(false);
  };

  const search = !searchable ? null : searching ? (
    <label className="flex h-7 w-[min(240px,70vw)] items-center gap-1.5 rounded-[6px] px-2 text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
      <Search size={14} className="shrink-0" />
      <input
        autoFocus
        data-bare=""
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => {
          if (!query) setSearching(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            closeSearch();
          }
        }}
        placeholder="Search"
        aria-label="Search conversations"
        className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] [@media(pointer:coarse)]:text-[16px]"
      />
      <button
        type="button"
        aria-label="Close search"
        onMouseDown={(e) => e.preventDefault()}
        onClick={closeSearch}
        className="easel-tap-target flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
      >
        <X size={12} />
      </button>
    </label>
  ) : (
    <Button
      variant="subtle"
      size="icon"
      className="easel-tap-target"
      aria-label="Search conversations"
      aria-expanded={false}
      onClick={() => setSearching(true)}
    >
      <Search size={15} />
    </Button>
  );

  return (
    <HubSection title="Recent" action={search}>
      {threads === null && !failed ? (
        <div className="flex flex-col" aria-hidden>
          {[62, 48, 71, 40].map((w) => (
            <div key={w} className="flex h-9 items-center gap-3 px-2">
              <Skeleton className="h-4 w-4 shrink-0" />
              <Skeleton className="h-3.5" style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      ) : null}
      {failed ? (
        <p className="px-2 py-2 text-[14px] text-[var(--text-secondary)]">
          Conversations couldn’t be loaded.{" "}
          <button
            type="button"
            className="underline underline-offset-2 outline-none focus-visible:shadow-[var(--shadow-focus)]"
            onClick={() => void reload()}
          >
            Try again
          </button>
        </p>
      ) : null}
      {threads && !threads.length ? (
        <p className="px-2 py-2 text-[14px] text-[var(--text-tertiary)]">
          {query ? "No conversations match." : (emptyHint ?? "No conversations yet.")}
        </p>
      ) : null}
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label} className="mt-3 first:mt-0">
          <h3 className="px-2 pb-0.5 pt-1 text-[12px] text-[var(--text-tertiary)]">
            {group.label}
          </h3>
          <HubList>
            {group.items.map((thread) => {
              if (actions.renaming === thread.id)
                return (
                  <li key={thread.id} className="flex items-center px-0.5 py-1">
                    <RenameInput thread={thread} actions={actions} className="w-full" />
                  </li>
                );
              const agent = thread.agentId ? names.get(thread.agentId) : null;
              const title = threadTitle(thread, names);
              const base = thread.agentId ? (
                <AgentAvatar icon={agent?.icon} seed={thread.agentId} size={18} />
              ) : (
                <MessageSquare size={16} />
              );
              return (
                <HubRow
                  key={thread.id}
                  active={thread.id === activeId}
                  onClick={() => onOpen(thread)}
                  icon={
                    working.has(thread.id) ? (
                      <span
                        className="flex items-center justify-center"
                        role="img"
                        aria-label="Working"
                      >
                        <AiMark size={15} working tone="violet" />
                      </span>
                    ) : (
                      <span className="relative flex items-center justify-center">
                        {base}
                        {thread.unread ? (
                          <span
                            className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[var(--ai)] shadow-[0_0_0_2px_var(--bg-primary)]"
                            role="img"
                            aria-label={`${thread.unread} unread`}
                          />
                        ) : null}
                      </span>
                    )
                  }
                  title={<span className={cn(thread.unread && "font-semibold")}>{title}</span>}
                  meta={
                    <span className="transition-opacity duration-[var(--dur-hover)] [li:focus-within_&]:opacity-0 [li:hover_&]:opacity-0 [@media(pointer:coarse)]:hidden">
                      {agent ? <span className="hidden sm:inline">{agent.name} · </span> : null}
                      {relativeDay(thread.lastMessageAt, true)}
                    </span>
                  }
                  trailing={<ThreadMenu thread={thread} title={title} actions={actions} />}
                />
              );
            })}
          </HubList>
        </div>
      ))}
    </HubSection>
  );
}

function PanelThreads({
  activeId,
  onOpen,
  compact,
  limit = 30,
  searchable = true,
  emptyHint,
}: ListProps) {
  const [query, setQuery] = useState("");
  const { threads, failed, names, reload, setThreads } = useThreads(query, limit);
  const actions = useThreadActions(reload, setThreads);
  const working = useSyncExternalStore(subscribeLive, liveThreadIds, liveThreadIds);
  const groups = groupThreads(threads ?? []);

  return (
    <div className="flex flex-col">
      {searchable ? (
        // Stays at the top while a long history scrolls under it.
        <div className="sticky top-0 z-10 -mx-1 -mt-1 bg-[var(--bg-primary)] px-1 pb-1 pt-1">
          <label className="mx-1 flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--bg-hover)] px-2 text-[var(--text-tertiary)] focus-within:shadow-[var(--shadow-focus)]">
            <Search size={14} />
            <input
              data-bare=""
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] [@media(pointer:coarse)]:text-[16px]"
            />
          </label>
        </div>
      ) : null}
      {threads === null && !failed ? (
        <div className="flex flex-col gap-1 px-1 py-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      ) : null}
      {failed ? (
        <p className="px-3 py-3 text-[13px] text-[var(--text-secondary)]">
          Conversations couldn’t be loaded.{" "}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => void reload()}
          >
            Try again
          </button>
        </p>
      ) : null}
      {threads && !threads.length ? (
        <p className="px-3 py-4 text-[13px] text-[var(--text-secondary)]">
          {query ? "No conversations match." : (emptyHint ?? "No conversations yet.")}
        </p>
      ) : null}
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <div className="flex h-7 items-end px-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
            {group.label}
          </div>
          <ul className="flex flex-col">
            {group.items.map((thread) => {
              const agent = thread.agentId ? names.get(thread.agentId) : null;
              const title = threadTitle(thread, names);
              return (
                <li key={thread.id} className="group relative">
                  {actions.renaming === thread.id ? (
                    <RenameInput
                      thread={thread}
                      actions={actions}
                      className="mx-1 w-[calc(100%-8px)]"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpen(thread)}
                      aria-current={thread.id === activeId ? "true" : undefined}
                      className={cn(
                        // On touch the menu is always showing: the title stops short of it.
                        "easel-hover flex w-full items-center gap-2 rounded-[6px] px-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] [@media(hover:none)]:pr-8",
                        compact ? "h-8" : "h-9",
                        thread.id === activeId && "bg-[var(--bg-hover)]",
                      )}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                        {thread.agentId ? (
                          <AgentAvatar icon={agent?.icon} seed={thread.agentId} size={18} />
                        ) : (
                          <MessageSquare size={14} />
                        )}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-[14px]",
                          thread.unread
                            ? "font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-primary)]",
                        )}
                      >
                        {title}
                      </span>
                      {agent ? (
                        <span className="hidden shrink-0 text-[12px] text-[var(--text-tertiary)] sm:inline">
                          {agent.name}
                        </span>
                      ) : null}
                      {working.has(thread.id) ? (
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center"
                          role="img"
                          aria-label="Working"
                        >
                          <AiMark size={13} working tone="violet" />
                        </span>
                      ) : thread.unread ? (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-[var(--ai)]"
                          aria-label={`${thread.unread} unread`}
                        />
                      ) : (
                        <span className="shrink-0 text-[12px] text-[var(--text-tertiary)] group-hover:opacity-0 [@media(hover:none)]:hidden">
                          {relativeDay(thread.lastMessageAt, true)}
                        </span>
                      )}
                    </button>
                  )}
                  {actions.renaming !== thread.id ? (
                    <ThreadMenu
                      thread={thread}
                      title={title}
                      actions={actions}
                      className="easel-hover-reveal absolute right-1 top-1/2 -translate-y-1/2"
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
