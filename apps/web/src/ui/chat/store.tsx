"use client";

import { BOT_AGENT, BOT_AGENT_ID } from "@/lib/chat/automations";
import { roomLabel } from "@/lib/chat/format";
import type {
  ChatAgent,
  ChatCategory,
  ChatHubEvent,
  ChatPerson,
  ChatRoomSummary,
} from "@/lib/chat/types";
import { apiGet } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { onWsHealth, wsBlocked } from "@/lib/ws-health";
import { usePresence, useWorkspace } from "@/ui/app/providers";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { chatPush } from "./chat-router";
import { ChatDialogHost } from "./dialog-host";
import { prefetchMessages } from "./message-cache";
import { dndActive, lookingAtEasel, notifyChat, setDndUntil, syncPush } from "./notifications";

/** Whether what we hold of someone already says what a fresh copy does. */
function samePerson(a: ChatPerson | undefined, b: ChatPerson): boolean {
  if (!a) return false;
  const sa = a.status;
  const sb = b.status;
  return (
    a.name === b.name &&
    a.avatarUrl === b.avatarUrl &&
    (a.accent ?? null) === (b.accent ?? null) &&
    (a.accent2 ?? null) === (b.accent2 ?? null) &&
    (sa?.emoji ?? null) === (sb?.emoji ?? null) &&
    (sa?.text ?? null) === (sb?.text ?? null) &&
    (sa?.until ?? null) === (sb?.until ?? null) &&
    (sa?.mode ?? "auto") === (sb?.mode ?? "auto")
  );
}

/** Do not disturb, asked of the server once, the first time something would notify. */
let dndLoaded: Promise<void> | null = null;
const loadDnd = (): Promise<void> => {
  dndLoaded ??= apiGet<{ prefs: { dndUntil?: string | null } }>("/api/notifications/prefs")
    .then((res) => setDndUntil(res.prefs.dndUntil))
    .catch(() => {
      dndLoaded = null;
    });
  return dndLoaded;
};

/**
 * Easel Chat's client state, shared by the sidebar, the quick switcher and the chat screen: the
 * rooms this person is in, with unread counts, and a directory of people and agents.
 *
 * Unread counts stay fresh without polling: while presence shows someone else online in the
 * workspace, one hibernatable WebSocket (`/ws/chat-unread`, the workspace's `ChatHub` object) says when a
 * room has something new. Alone in the workspace there is nobody to write, so there is no
 * stream at all. A browser that can't hold sockets has no presence either, so it refreshes the
 * list when the tab comes back into view and once a minute while it's visible.
 */

type ChatStore = {
  enabled: boolean;
  /** The workspace has chat turned off (as opposed to a guest, who never has it). */
  chatOff: boolean;
  rooms: ChatRoomSummary[] | null;
  /** The workspace's channel categories, in order. */
  categories: ChatCategory[];
  /** Admins arrange categories. */
  canManageCategories: boolean;
  setCategories: (next: ChatCategory[]) => void;
  /** Rooms by id, including ones opened but not joined (a public channel being previewed). */
  room: (id: string) => ChatRoomSummary | undefined;
  refresh: () => Promise<void>;
  upsertRoom: (room: ChatRoomSummary) => void;
  dropRoom: (id: string) => void;
  patchRoom: (id: string, patch: Partial<ChatRoomSummary>) => void;
  /** The room on screen: its news is read as it arrives, so it never counts as unread. */
  setActiveRoom: (id: string | null) => void;
  activeRoom: string | null;
  people: Record<string, ChatPerson>;
  agents: Record<string, ChatAgent>;
  learn: (dir: { people?: Record<string, ChatPerson>; agents?: Record<string, ChatAgent> }) => void;
  /** Everyone who can chat here, loaded once on first ask. */
  loadPeople: () => Promise<ChatPerson[]>;
  totals: { unread: number; mentions: number };
  href: (roomId?: string, messageId?: string) => string;
  label: (room: ChatRoomSummary) => string;
};

const Ctx = createContext<ChatStore | null>(null);

export const useChat = (): ChatStore => {
  const value = useContext(Ctx);
  if (!value) throw new Error("useChat must be used inside ChatProvider");
  return value;
};

/** Null outside the provider (guests, published pages). */
export const useOptionalChat = () => useContext(Ctx);

const SSE_LINGER_MS = 20_000;
/** The runtime answers this itself; it keeps proxies from closing an idle socket. */
const STREAM_PING_MS = 30_000;
/** Fired for the room on screen when the unread stream says it has something new. */
export const CHAT_NEWS_EVENT = "easel:chat-news";
const BLOCKED_REFRESH_MS = 60_000;

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { user, workspace } = useWorkspace();
  // Members only, and only while the workspace has chat on (Settings > Workspace).
  const enabled = user.role !== "guest" && workspace.chat !== false;
  const presence = usePresence();
  const router = useRouter();
  const { toast } = useToast();
  const [rooms, setRooms] = useState<ChatRoomSummary[] | null>(null);
  const [categories, setCategories] = useState<ChatCategory[]>([]);
  const [canManageCategories, setCanManageCategories] = useState(false);
  const [extra, setExtra] = useState<Record<string, ChatRoomSummary>>({});
  const [activeRoom, setActiveRoomState] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const [people, setPeople] = useState<Record<string, ChatPerson>>({});
  const [agents, setAgents] = useState<Record<string, ChatAgent>>({
    [BOT_AGENT_ID]: { ...BOT_AGENT },
  });
  const peopleList = useRef<Promise<ChatPerson[]> | null>(null);
  const roomsRef = useRef<ChatRoomSummary[] | null>(null);
  roomsRef.current = rooms;
  const seq = useRef(0);

  const learn = useCallback(
    (dir: { people?: Record<string, ChatPerson>; agents?: Record<string, ChatAgent> }) => {
      if (dir.people && Object.keys(dir.people).length)
        setPeople((prev) => {
          for (const [id, p] of Object.entries(dir.people!))
            if (!samePerson(prev[id], p)) return { ...prev, ...dir.people };
          return prev;
        });
      if (dir.agents && Object.keys(dir.agents).length)
        setAgents((prev) => {
          for (const [id, a] of Object.entries(dir.agents!))
            if (!prev[id] || prev[id].name !== a.name || prev[id].icon !== a.icon)
              return { ...prev, ...dir.agents };
          return prev;
        });
    },
    [],
  );

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const mine = ++seq.current;
    try {
      const res = await apiGet<{
        rooms: ChatRoomSummary[];
        categories: ChatCategory[];
        canManageCategories: boolean;
      }>("/api/chat/rooms");
      if (mine !== seq.current) return;
      setCategories(res.categories ?? []);
      setCanManageCategories(!!res.canManageCategories);
      const active = activeRef.current;
      const next = res.rooms.map((r) =>
        r.id === active ? { ...r, unread: 0, mentions: 0, lastReadSeq: r.lastSeq } : r,
      );
      setRooms(next);
      saveSnapshot(workspace.id, next, res.categories ?? [], !!res.canManageCategories);
      // The rooms with something new are the likeliest next click: have their messages ready.
      for (const r of next.filter((r) => r.unread > 0 && r.id !== active).slice(0, 3))
        void prefetchMessages(r.id);
      const found: Record<string, ChatPerson> = {};
      for (const r of res.rooms) for (const m of r.members) found[m.id] = m;
      learn({ people: found });
    } catch {
      // The list stays as it was; the next event or focus tries again.
    }
  }, [enabled, learn, workspace.id]);

  useEffect(() => {
    // Last visit's list draws at once; the request behind it brings it up to date.
    const saved = readSnapshot(workspace.id);
    setRooms(saved?.rooms ?? null);
    if (saved) {
      setCategories(saved.categories);
      setCanManageCategories(saved.canManage);
    }
    setExtra({});
    void refresh();
  }, [workspace.id, refresh]);

  // Where notifications are on, keep this browser's push subscription with the server (no
  // request at all when it already has it), so pings reach you with Easel closed.
  useEffect(() => {
    if (enabled) void syncPush(user.id);
  }, [enabled, user.id]);

  const patchRoom = useCallback((id: string, patch: Partial<ChatRoomSummary>) => {
    setRooms((prev) => prev?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? prev);
    setExtra((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev));
  }, []);

  const upsertRoom = useCallback(
    (room: ChatRoomSummary) => {
      const found: Record<string, ChatPerson> = {};
      for (const m of room.members) found[m.id] = m;
      learn({ people: found });
      if (!room.joined) {
        setExtra((prev) => ({ ...prev, [room.id]: room }));
        setRooms((prev) => prev?.filter((r) => r.id !== room.id) ?? prev);
        return;
      }
      setExtra((prev) => {
        if (!prev[room.id]) return prev;
        const { [room.id]: _gone, ...rest } = prev;
        return rest;
      });
      setRooms((prev) => {
        if (!prev) return [room];
        const at = prev.findIndex((r) => r.id === room.id);
        if (at === -1) return [...prev, room];
        const next = prev.slice();
        next[at] = room;
        return next;
      });
    },
    [learn],
  );

  const dropRoom = useCallback((id: string) => {
    setRooms((prev) => prev?.filter((r) => r.id !== id) ?? prev);
    setExtra((prev) => {
      if (!prev[id]) return prev;
      const { [id]: _gone, ...rest } = prev;
      return rest;
    });
  }, []);

  const setActiveRoom = useCallback((id: string | null) => {
    activeRef.current = id;
    setActiveRoomState(id);
  }, []);

  const room = useCallback(
    (id: string) => rooms?.find((r) => r.id === id) ?? extra[id],
    [rooms, extra],
  );

  const loadPeople = useCallback(() => {
    peopleList.current ??= apiGet<{ people: ChatPerson[] }>("/api/chat/people")
      .then((res) => {
        learn({ people: Object.fromEntries(res.people.map((p) => [p.id, p])) });
        return res.people;
      })
      .catch((e) => {
        peopleList.current = null;
        throw e;
      });
    return peopleList.current;
  }, [learn]);

  const href = useCallback(
    (roomId?: string, messageId?: string) =>
      workspacePath(
        workspace.slug,
        roomId ? `chat/${roomId}${messageId ? `/${messageId}` : ""}` : "chat",
      ),
    [workspace.slug],
  );

  // ----- The unread stream ------------------------------------------------------------------

  const othersOnline = useMemo(
    () => presence.some((p) => p.userId !== user.id),
    [presence, user.id],
  );
  const [streamWanted, setStreamWanted] = useState(false);
  const blockedRef = useRef(false);
  blockedRef.current = wsBlocked();
  useEffect(() => {
    if (othersOnline) {
      setStreamWanted(true);
      return;
    }
    // Someone stepping away for a moment shouldn't cost a reconnect.
    const timer = setTimeout(() => setStreamWanted(false), SSE_LINGER_MS);
    return () => clearTimeout(timer);
  }, [othersOnline]);

  const onHub = useRef<(event: ChatHubEvent) => void>(() => {});
  onHub.current = (event) => {
    if (event.t === "rooms") {
      void refresh();
      return;
    }
    if (event.t === "turn") {
      // It is your move in a game of chess: refresh the list, and say so unless you are looking at it.
      window.dispatchEvent(new CustomEvent("easel:chess-turn"));
      const here = activeRef.current === event.roomId && document.visibilityState === "visible";
      if (here) return;
      const words = event.san
        ? `${event.from} played ${event.san}`
        : `${event.from} is ready to play`;
      if (lookingAtEasel())
        toast(`Your move: ${words}`, {
          action: {
            label: "Open",
            onClick: () => chatPush(router, href(event.roomId, event.messageId ?? undefined)),
          },
        });
      else
        void loadDnd().then(() => {
          if (dndActive()) return;
          notifyChat({
            roomId: event.roomId,
            title: "Your move in chess",
            body: words,
            url: href(event.roomId, event.messageId ?? undefined),
            onOpen: () => chatPush(router, href(event.roomId, event.messageId ?? undefined)),
          });
        });
      return;
    }
    const known = roomsRef.current?.find((r) => r.id === event.roomId);
    if (!known) {
      void refresh();
      return;
    }
    if (event.seq <= known.lastSeq) return;
    // The room on screen fetches what's new itself (it may have no socket of its own).
    if (activeRef.current === event.roomId)
      window.dispatchEvent(new CustomEvent(CHAT_NEWS_EVENT, { detail: event }));
    const here = activeRef.current === event.roomId && document.visibilityState === "visible";
    const unread = here ? 0 : Math.max(0, event.seq - known.lastReadSeq);
    const ping = !here && event.ping && known.notify !== "none";
    patchRoom(event.roomId, {
      lastSeq: event.seq,
      lastMessageAt: new Date().toISOString(),
      unread,
      lastReadSeq: here ? event.seq : known.lastReadSeq,
      mentions: known.mentions + (ping ? 1 : 0),
      hidden: false,
    });
    const where = known.kind === "channel" ? `#${known.name}` : roomLabel(known);
    const from = event.from;
    const away = event.ping && known.notify !== "none" && !lookingAtEasel();
    if (!from || !away) return;
    // Do not disturb holds the desktop notification.
    void loadDnd().then(() => {
      if (dndActive()) return;
      // Away from Easel (another tab or app), the same news reaches the desktop, if allowed.
      if (away)
        notifyChat({
          roomId: event.roomId,
          title: known.kind === "dm" ? from : `${from} in ${where}`,
          body: event.preview || "Sent a message",
          url: href(event.roomId),
          onOpen: () => chatPush(router, href(event.roomId)),
        });
    });
  };

  // A hibernatable WebSocket (chat-hub.ts): kept alive with a bare "ping" the runtime answers
  // itself, so an idle stream costs the Durable Object nothing.
  useEffect(() => {
    if (!enabled || !streamWanted || typeof WebSocket === "undefined" || blockedRef.current) return;
    let closed = false;
    let retry = 0;
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (closed) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const current = new WebSocket(
        `${protocol}//${location.host}/ws/chat-unread?ws=${encodeURIComponent(workspace.id)}`,
      );
      socket = current;
      current.onopen = () => {
        retry = 0;
        // A reconnect may have missed news: look again.
        if (opened) void refresh();
        opened = true;
        clearInterval(ping);
        ping = setInterval(
          () => current.readyState === WebSocket.OPEN && current.send("ping"),
          STREAM_PING_MS,
        );
      };
      current.onmessage = (message) => {
        if (message.data === "pong") return;
        try {
          onHub.current(JSON.parse(message.data as string) as ChatHubEvent);
        } catch {}
      };
      current.onclose = () => {
        clearInterval(ping);
        if (closed) return;
        timer = setTimeout(connect, Math.min(30_000, 1_000 * 2 ** retry++));
      };
    };

    // The list may have moved while there was no stream.
    void refresh();
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      socket?.close();
    };
  }, [enabled, streamWanted, workspace.id, refresh]);

  // Without sockets there is no presence and so no stream: look again on focus, and now and
  // then while the tab is in view.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setBlocked(wsBlocked());
    return onWsHealth(setBlocked);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && (blocked || !streamWanted)) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = blocked
      ? setInterval(() => {
          if (document.visibilityState === "visible") void refresh();
        }, BLOCKED_REFRESH_MS)
      : undefined;
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [enabled, blocked, streamWanted, refresh]);

  const totals = useMemo(() => {
    let unread = 0;
    let mentions = 0;
    for (const r of rooms ?? []) {
      if (r.id === activeRoom || r.notify === "none") continue;
      if (r.unread > 0) unread++;
      mentions += r.mentions;
    }
    return { unread, mentions };
  }, [rooms, activeRoom]);

  const value = useMemo<ChatStore>(
    () => ({
      enabled,
      chatOff: workspace.chat === false,
      rooms,
      categories,
      canManageCategories,
      setCategories,
      room,
      refresh,
      upsertRoom,
      dropRoom,
      patchRoom,
      setActiveRoom,
      activeRoom,
      people,
      agents,
      learn,
      loadPeople,
      totals,
      href,
      label: roomLabel,
    }),
    [
      enabled,
      workspace.chat,
      rooms,
      categories,
      canManageCategories,
      room,
      refresh,
      upsertRoom,
      dropRoom,
      patchRoom,
      setActiveRoom,
      activeRoom,
      people,
      agents,
      learn,
      loadPeople,
      totals,
      href,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {enabled ? <ChatDialogHost /> : null}
    </Ctx.Provider>
  );
}

/**
 * Channels grouped under their categories, Discord style: uncategorised ones first (with no
 * heading), then each category in the workspace's order, channels A to Z within. A category
 * that has no channels for this list is kept, so a section can still show its heading.
 */
export function groupByCategory<T extends Pick<ChatRoomSummary, "categoryId" | "name">>(
  channels: T[],
  categories: ChatCategory[],
): { category: ChatCategory | null; rooms: T[] }[] {
  const known = new Set(categories.map((c) => c.id));
  const byName = (a: T, b: T) => (a.name ?? "").localeCompare(b.name ?? "");
  const loose = channels.filter((r) => !r.categoryId || !known.has(r.categoryId)).sort(byName);
  return [
    { category: null, rooms: loose },
    ...[...categories]
      .sort((a, b) => a.position - b.position)
      .map((category) => ({
        category,
        rooms: channels.filter((r) => r.categoryId === category.id).sort(byName),
      })),
  ];
}

/** Rooms in sidebar order: unread first within each group would jump about, so by recency. */
const SNAPSHOT_KEY = (workspaceId: string) => `easel:chat-rooms:${workspaceId}`;
type Snapshot = { rooms: ChatRoomSummary[]; categories: ChatCategory[]; canManage: boolean };

function saveSnapshot(
  workspaceId: string,
  rooms: ChatRoomSummary[],
  categories: ChatCategory[],
  canManage: boolean,
) {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY(workspaceId),
      JSON.stringify({ rooms, categories, canManage } satisfies Snapshot),
    );
  } catch {}
}

function readSnapshot(workspaceId: string): Snapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY(workspaceId));
    const parsed = raw ? (JSON.parse(raw) as Snapshot) : null;
    return parsed && Array.isArray(parsed.rooms) ? parsed : null;
  } catch {
    return null;
  }
}

export function sortRooms(rooms: ChatRoomSummary[]): ChatRoomSummary[] {
  return rooms.slice().sort((a, b) => {
    if (a.kind === "channel" && b.kind === "channel")
      return (a.name ?? "").localeCompare(b.name ?? "");
    return (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt);
  });
}
