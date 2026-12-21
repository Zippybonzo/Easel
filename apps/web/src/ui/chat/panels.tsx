"use client";

import { excerpt, roomLabel, timeLabel } from "@/lib/chat/format";
import type {
  ChatDirectory,
  ChatMessagesPage,
  ChatPerson,
  ChatRoomSummary,
  ChatSearchHit,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { usePresence, useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import {
  Hash,
  MessageSquare,
  MoreHorizontal,
  Pin,
  Search,
  UserMinus,
  UserPlus,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { PRESENCE_LABEL, StatusLine, presenceTone } from "@/ui/profile/bits";
import { ProfileTrigger, findDm } from "@/ui/profile/profile-card";
import { useToast } from "@/ui/toast";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AgentBadge, AuthorAvatar } from "./bits";
import { useChatRouter } from "./chat-router";
import { useChat } from "./store";

export type PanelKind = "members" | "pins" | "search";

/**
 * What a list last showed, so opening it again paints at once and refreshes underneath. Keys
 * carry an id that is unique everywhere (a room, or workspace and viewer).
 */
const remembered = new Map<string, unknown>();
export const recall = <T,>(key: string): T | null => (remembered.get(key) as T | undefined) ?? null;
export const remember = <T,>(key: string, value: T): T => {
  remembered.set(key, value);
  return value;
};

const TITLES: Record<PanelKind, string> = {
  members: "Members",
  pins: "Pinned messages",
  search: "Search",
};

export function RoomPanel({
  kind,
  room,
  onClose,
  onJump,
  onAddPeople,
}: {
  kind: PanelKind;
  room: ChatRoomSummary;
  onClose: () => void;
  onJump: (messageId: string) => void;
  onAddPeople: () => void;
}) {
  return (
    <aside className="easel-chat-panel" aria-label={TITLES[kind]}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-4">
        <span className="text-[14px] font-semibold">{TITLES[kind]}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="easel-hover ml-auto flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X size={15} />
        </button>
      </div>
      <div key={kind} className="easel-chat-panel-body easel-scroll min-h-0 flex-1 overflow-y-auto">
        {kind === "members" ? (
          <MembersList room={room} onAddPeople={onAddPeople} />
        ) : kind === "pins" ? (
          <PinsList room={room} onJump={onJump} />
        ) : (
          <SearchBox roomId={room.id} onOpen={(hit) => onJump(hit.message.id)} autoFocus />
        )}
      </div>
    </aside>
  );
}

type Member = ChatPerson & { role: "owner" | "member" };

function MembersList({ room, onAddPeople }: { room: ChatRoomSummary; onAddPeople: () => void }) {
  const chat = useChat();
  const { user } = useWorkspace();
  const presence = usePresence();
  const router = useChatRouter();
  const { toast } = useToast();
  const key = `members:${room.id}`;
  const [members, setMembers] = useState<Member[] | null>(() => recall<Member[]>(key));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const online = useMemo(() => new Set(presence.map((p) => p.userId)), [presence]);

  useEffect(() => {
    let live = true;
    apiGet<{ members: Member[] }>(`/api/chat/rooms/${room.id}/members`)
      .then((res) => {
        if (!live) return;
        setFailed(false);
        setMembers(remember(key, res.members));
        chat.learn({ people: Object.fromEntries(res.members.map((m) => [m.id, m])) });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [room.id, room.memberCount, attempt]);

  // Statuses change while the list is open; fetching again quietly keeps it honest.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "visible") return;
      apiGet<{ members: Member[] }>(`/api/chat/rooms/${room.id}/members`)
        .then((res) => {
          setMembers(remember(key, res.members));
          chat.learn({ people: Object.fromEntries(res.members.map((m) => [m.id, m])) });
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(again, 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [room.id]);

  const openDm = async (id: string) => {
    // A conversation you already have open is one address change away; no need to ask.
    const known = findDm(chat.rooms, id);
    if (known) return router.push(chat.href(known.id));
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>("/api/chat/rooms", {
        kind: "dm",
        userId: id,
      });
      chat.upsertRoom(res.room);
      router.push(chat.href(res.room.id));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t open that conversation", {
        tone: "error",
      });
    }
  };

  const remove = async (id: string) => {
    const before = members;
    if (before)
      setMembers(
        remember(
          key,
          before.filter((m) => m.id !== id),
        ),
      );
    try {
      await apiDelete(`/api/chat/rooms/${room.id}/members?userId=${id}`);
    } catch (e) {
      if (before) setMembers(remember(key, before));
      toast(e instanceof ApiError ? e.message : "Couldn’t remove them", { tone: "error" });
    }
  };

  const sorted = useMemo(
    () =>
      (members ?? []).slice().sort((a, b) => {
        const oa = online.has(a.id) ? 0 : 1;
        const ob = online.has(b.id) ? 0 : 1;
        return oa - ob || a.name.localeCompare(b.name);
      }),
    [members, online],
  );

  return (
    <div className="flex flex-col p-2">
      <Button variant="subtle" size="sm" className="mb-1 justify-start" onClick={onAddPeople}>
        <UserPlus size={15} /> Add people
      </Button>
      {room.agents.length ? (
        <>
          <PanelLabel>Agents</PanelLabel>
          {room.agents.map((id) => {
            const agent = chat.agents[id];
            return agent ? (
              <div key={id} className="easel-chat-person">
                <AuthorAvatar agent={agent} size={24} />
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                <AgentBadge />
              </div>
            ) : null;
          })}
        </>
      ) : null}
      <PanelLabel>
        {members ? `${members.length} ${members.length === 1 ? "person" : "people"}` : "People"}
      </PanelLabel>
      {members === null && failed ? (
        <LoadFailed what="the members" onRetry={() => setAttempt((n) => n + 1)} />
      ) : null}
      {members === null && !failed
        ? [0, 1, 2].map((i) => (
            <div key={i} className="easel-chat-person">
              <div className="h-6 w-6 animate-pulse rounded-full bg-[var(--bg-hover)]" />
              <div className="h-3 w-24 animate-pulse rounded bg-[var(--bg-hover)]" />
            </div>
          ))
        : sorted.map((m) => {
            const person = chat.people[m.id] ?? m;
            const tone = presenceTone(online.has(m.id), person.status);
            return (
              <div
                key={m.id}
                className={cn(
                  "easel-chat-person group/person",
                  person.status && (person.status.emoji || person.status.text) && "has-status",
                )}
              >
                <ProfileTrigger person={{ ...m, ...person }} side="left" align="start">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[6px] text-left outline-none focus-visible:shadow-[var(--shadow-focus)]"
                  >
                    <span className="relative shrink-0">
                      <AuthorAvatar person={{ ...m, ...person }} size={24} />
                      <span
                        className={cn("easel-chat-dot", `is-${tone}`)}
                        role="img"
                        aria-label={PRESENCE_LABEL[tone]}
                      />
                    </span>
                    <span className="easel-chat-person-text">
                      <span className="truncate">
                        {m.name}
                        {m.id === user.id ? (
                          <span className="ml-1 text-[var(--text-tertiary)]">(you)</span>
                        ) : null}
                      </span>
                      <StatusLine status={person.status} className="easel-chat-person-status" />
                    </span>
                  </button>
                </ProfileTrigger>
                {m.role === "owner" && room.kind === "channel" ? (
                  <span className="text-[11px] text-[var(--text-tertiary)]">Owner</span>
                ) : null}
                {m.id !== user.id ? (
                  <Menu>
                    <MenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Options for ${m.name}`}
                        className="easel-hover flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] group-hover/person:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontal size={14} />
                      </button>
                    </MenuTrigger>
                    <MenuContent align="end" className="w-[200px]">
                      <MenuItem
                        icon={<MessageSquare size={15} />}
                        onSelect={() => void openDm(m.id)}
                      >
                        Message
                      </MenuItem>
                      {room.canManage ? (
                        <MenuItem
                          destructive
                          icon={<UserMinus size={15} />}
                          onSelect={() => void remove(m.id)}
                        >
                          Remove from {room.kind === "channel" ? "channel" : "group"}
                        </MenuItem>
                      ) : null}
                    </MenuContent>
                  </Menu>
                ) : null}
              </div>
            );
          })}
    </div>
  );
}

function PanelLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2 pb-1 pt-3 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
      {children}
    </div>
  );
}

function PinsList({ room, onJump }: { room: ChatRoomSummary; onJump: (id: string) => void }) {
  const chat = useChat();
  const { user } = useWorkspace();
  const key = `pins:${room.id}`;
  const [page, setPage] = useState<ChatMessagesPage | null>(() => recall<ChatMessagesPage>(key));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    apiGet<ChatMessagesPage>(`/api/chat/rooms/${room.id}/pins`)
      .then((res) => {
        if (!live) return;
        chat.learn(res);
        setPage(remember(key, res));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [room.id, attempt]);
  if (!page && failed)
    return <LoadFailed what="pinned messages" onRetry={() => setAttempt((n) => n + 1)} />;
  if (!page) return <ListSkeleton />;
  if (!page.messages.length)
    return (
      <Empty icon={<Pin size={20} />} title="Nothing pinned yet">
        Pin a message from its ⋯ menu and it’ll be kept here for everyone.
      </Empty>
    );
  return (
    <div className="flex flex-col gap-1 p-2">
      {page.messages.map((m) => (
        <MessageCard
          key={m.id}
          authorId={m.authorId}
          agentId={m.agentId}
          at={m.createdAt}
          me={user.id}
          onClick={() => onJump(m.id)}
        >
          {excerpt(m.body, 220, {
            person: (id) => chat.people[id]?.name,
            agent: (id) => chat.agents[id]?.name,
            room: (id) => chat.room(id)?.name,
          })}
        </MessageCard>
      ))}
    </div>
  );
}

export function MessageCard({
  authorId,
  agentId,
  at,
  me,
  onClick,
  children,
  context,
}: {
  authorId: string;
  agentId: string | null;
  at: string;
  me: string;
  onClick: () => void;
  children: ReactNode;
  context?: ReactNode;
}) {
  const chat = useChat();
  const person = chat.people[authorId];
  const agent = agentId ? chat.agents[agentId] : null;
  return (
    <button type="button" onClick={onClick} className="easel-chat-card">
      <AuthorAvatar person={person} agent={agent} size={24} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-[13px] font-semibold">
            {agent?.name ?? (authorId === me ? "You" : (person?.name ?? "Someone"))}
          </span>
          {context}
          <span className="ml-auto shrink-0 text-[11px] text-[var(--text-tertiary)]">
            {new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{" "}
            {timeLabel(at)}
          </span>
        </span>
        <span className="mt-0.5 block text-[13px] leading-[18px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
          {children}
        </span>
      </span>
    </button>
  );
}

/** Message search: within a room, or across every room you can read (the chat home). */
export function SearchBox({
  roomId,
  onOpen,
  autoFocus,
}: {
  roomId?: string;
  onOpen: (hit: ChatSearchHit) => void;
  autoFocus?: boolean;
}) {
  const chat = useChat();
  const { user } = useWorkspace();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ChatSearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const router = useChatRouter();
  const seq = useRef(0);
  const everywhere = `${chat.href()}/search?${new URLSearchParams({ q: q.trim() })}`;

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      seq.current++;
      setResults(null);
      setBusy(false);
      return;
    }
    const mine = ++seq.current;
    setBusy(true);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query });
      if (roomId) params.set("room", roomId);
      apiGet<{ hits: ChatSearchHit[] } & ChatDirectory>(`/api/chat/search?${params}`)
        .then((res) => {
          if (mine !== seq.current) return;
          chat.learn(res);
          setFailed(false);
          setResults(res.hits);
        })
        .catch(() => {
          if (mine !== seq.current) return;
          setFailed(true);
          setResults([]);
        })
        .finally(() => mine === seq.current && setBusy(false));
    }, 120);
    return () => clearTimeout(timer);
  }, [q, roomId]);

  // Kept as a real link (open in a new tab works); a plain click stays in the app.
  const goEverywhere = (e: React.MouseEvent) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    router.push(everywhere);
  };

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 bg-[var(--bg-primary)] p-2">
        <label className="easel-chat-search">
          <Search size={15} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            autoFocus={autoFocus}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={roomId ? "Search this conversation" : "Search all messages"}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          {busy ? <span className="easel-chat-spinner" aria-hidden /> : null}
        </label>
      </div>
      {results === null ? (
        <Empty
          icon={<Search size={20} />}
          title={roomId ? "Search this conversation" : "Search Easel Chat"}
        >
          Words match from their start, so “deplo” finds “deploy”.
        </Empty>
      ) : results.length === 0 ? (
        busy ? (
          <ListSkeleton />
        ) : (
          <Empty
            icon={<Search size={20} />}
            title={failed ? "Search didn’t work" : "No messages found"}
          >
            {failed ? "Check your connection and type again." : "Try fewer or different words."}
            {roomId && !failed ? (
              <span className="mt-2 block">
                <a
                  href={everywhere}
                  onClick={goEverywhere}
                  className="text-[var(--accent-text)] hover:underline"
                >
                  Search all channels for “{q.trim()}”
                </a>
              </span>
            ) : null}
          </Empty>
        )
      ) : (
        <div className="flex flex-col gap-1 px-2 pb-2">
          {results.map((hit) => (
            <MessageCard
              key={hit.message.id}
              authorId={hit.message.authorId}
              agentId={hit.message.agentId}
              at={hit.message.createdAt}
              me={user.id}
              onClick={() => onOpen(hit)}
              context={
                roomId ? null : (
                  <span className="flex min-w-0 items-center gap-0.5 truncate text-[11px] text-[var(--text-tertiary)]">
                    {hit.room.kind === "channel" ? <Hash size={10} /> : null}
                    {hit.room.kind === "channel"
                      ? hit.room.name
                      : roomLabel({ ...hit.room, members: chat.room(hit.room.id)?.members ?? [] })}
                  </span>
                )
              }
            >
              <Snippet text={hit.snippet} />
            </MessageCard>
          ))}
          <a
            href={everywhere}
            onClick={goEverywhere}
            className="easel-hover mt-1 flex h-8 items-center justify-center gap-1.5 rounded-[6px] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <Search size={13} />
            {roomId ? "Search all channels" : "See all results"}
          </a>
        </div>
      )}
    </div>
  );
}

/** Search snippets come back with each hit between \u0001 and \u0002 (see searchMessages in server/chat/messages). */
const MARKED = new RegExp(
  `(${String.fromCharCode(1)}[^${String.fromCharCode(2)}]*${String.fromCharCode(2)})`,
  "g",
);

export function Snippet({ text }: { text: string }) {
  const chat = useChat();
  const parts = text.split(MARKED);
  const names = {
    person: (id: string) => chat.people[id]?.name,
    agent: (id: string) => chat.agents[id]?.name,
    room: (id: string) => chat.room(id)?.name,
  };
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("\u0001") ? (
          <mark key={i} className="easel-chat-mark">
            {excerpt(part.slice(1, -1), 200, names)}
          </mark>
        ) : (
          <span key={i}>
            {part.replace(/<(@agent:|@|#)([A-Za-z0-9_-]{1,40})>/g, (_m, k: string, id: string) =>
              k === "#"
                ? `#${names.room(id) ?? "channel"}`
                : `@${(k === "@" ? names.person(id) : names.agent(id)) ?? "someone"}`,
            )}
          </span>
        ),
      )}
    </>
  );
}

export function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-3" aria-hidden>
      {[0.8, 0.55, 0.7].map((w, i) => (
        <div key={i} className="flex gap-2.5">
          <div className="h-6 w-6 shrink-0 animate-pulse rounded-full bg-[var(--bg-hover)]" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-2.5 w-20 animate-pulse rounded bg-[var(--bg-hover)]" />
            <div
              className="h-2.5 animate-pulse rounded bg-[var(--bg-hover)]"
              style={{ width: `${w * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A list that couldn't be fetched says so, rather than passing for an empty one. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-[13px] text-[var(--text-secondary)]">
      Couldn’t load {what}.
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
}: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="easel-chat-empty">
      <span className="easel-chat-empty-icon">{icon}</span>
      <div className="text-[14px] font-medium text-[var(--text-primary)]">{title}</div>
      {children ? <p className="text-[13px] text-[var(--text-secondary)]">{children}</p> : null}
    </div>
  );
}
