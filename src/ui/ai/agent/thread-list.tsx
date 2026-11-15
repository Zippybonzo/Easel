"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { MessageSquare, MoreHorizontal, Pencil, Search, Trash2 } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar } from "../agent-avatar";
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

export function relativeDay(iso: string): string {
  const then = new Date(iso);
  const now = new Date();
  const days = Math.floor(
    (now.setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return then.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString(undefined, { weekday: "long" });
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

export function ThreadList({
  activeId,
  onOpen,
  compact,
  limit = 30,
  searchable = true,
  emptyHint,
}: {
  activeId?: string | null;
  onOpen: (thread: ThreadRow) => void;
  compact?: boolean;
  limit?: number;
  searchable?: boolean;
  emptyHint?: string;
}) {
  const [query, setQuery] = useState("");
  const { threads, failed, names, reload, setThreads } = useThreads(query, limit);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const confirm = useConfirm();
  const { toast } = useToast();
  const working = useSyncExternalStore(subscribeLive, liveThreadIds, liveThreadIds);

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

  return (
    <div className="flex flex-col">
      {searchable ? (
        <label className="mx-1 mb-1 flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--bg-hover)] px-2 text-[var(--text-tertiary)] focus-within:shadow-[var(--shadow-focus)]">
          <Search size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] [@media(pointer:coarse)]:text-[16px]"
          />
        </label>
      ) : null}
      {threads === null && !failed ? (
        <div className="flex flex-col gap-1 px-1 py-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded-[8px] bg-[var(--bg-hover)] opacity-60"
            />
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
      <ul className="flex flex-col">
        {threads?.map((thread) => {
          const agent = thread.agentId ? names.get(thread.agentId) : null;
          const title = thread.title || (agent ? `Messages from ${agent.name}` : "New chat");
          return (
            <li key={thread.id} className="group relative">
              {renaming === thread.id ? (
                <input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => void rename(thread)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void rename(thread);
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                  aria-label="Conversation title"
                  className="mx-1 h-8 w-[calc(100%-8px)] rounded-[8px] bg-[var(--bg-primary)] px-2 text-[14px] outline-none shadow-[var(--shadow-focus)]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => onOpen(thread)}
                  aria-current={thread.id === activeId ? "true" : undefined}
                  className={cn(
                    "easel-hover flex w-full items-center gap-2 rounded-[8px] px-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]",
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
                      {relativeDay(thread.lastMessageAt)}
                    </span>
                  )}
                </button>
              )}
              {renaming !== thread.id ? (
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`More options for ${title}`}
                      className="easel-hover-reveal absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] data-[state=open]:opacity-100"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end" className="w-[180px]">
                    <MenuItem
                      icon={<Pencil size={15} />}
                      onSelect={() => {
                        setDraft(title);
                        setRenaming(thread.id);
                      }}
                    >
                      Rename
                    </MenuItem>
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      destructive
                      onSelect={() => void remove(thread)}
                    >
                      Delete
                    </MenuItem>
                  </MenuContent>
                </Menu>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
