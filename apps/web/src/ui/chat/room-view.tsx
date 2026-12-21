"use client";

import { parseActivityBody } from "@/lib/activities/registry";
import type { ChatWhisper } from "@/lib/chat/automations";
import { dayLabel, roomLabel } from "@/lib/chat/format";
import type {
  ChatDirectory,
  ChatMessage,
  ChatMessagesPage,
  ChatRoomEvent,
  ChatRoomSummary,
  ChatThinking,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { useWorkspace } from "@/ui/app/providers";
import { PageChrome } from "@/ui/app/shell";
import { AvatarStack } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  ArrowDown,
  Bell,
  Hash,
  Lock,
  Palette,
  Pin,
  Search,
  Settings,
  Sparkles,
  UserPlus,
  Users,
  Zap,
} from "@/ui/icons";
import { StatusLine } from "@/ui/profile/bits";
import { ProfileTrigger } from "@/ui/profile/profile-card";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import {
  Fragment,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { receiveGame } from "./activities/chess-store";
import { ActivityHostProvider } from "./activities/host";
import { AutomationsDialog } from "./automations-dialog";
import { BackgroundDialog, ChatBackdrop, roomBackdropSrc } from "./backdrop";
import { AuthorAvatar, RoomIcon, TypingDots } from "./bits";
import { useChatRouter } from "./chat-router";
import { Composer, type ComposerHandle } from "./composer";
import { AddPeopleDialog, AgentsDialog, RoomSettingsDialog } from "./dialogs";
import { toDisplay } from "./mentions";
import { type MessageActions, MessageRow, continues } from "./message";
import { cachedMessages, loadNewestMessages } from "./message-cache";
import { knownPageTitle } from "./page-refs";
import { type PanelKind, RoomPanel } from "./panels";
import { type LiveMode, useRoomLive } from "./realtime";
import { CHAT_NEWS_EVENT, useChat } from "./store";
import { WhisperRow } from "./whisper";

/** A new key restarts the backdrop's fade when someone picks a different one. */
const backdropKey = (bg: NonNullable<ChatRoomSummary["background"]>) =>
  bg.kind === "preset" ? bg.id : bg.kind === "color" ? bg.color : bg.fileId;

type Local = { pending?: boolean; failed?: boolean; fresh?: boolean };
type Row = ChatMessage & Local;

const TYPING_SHOWN_MS = 6_000;
const AGENT_WAIT_MS = 120_000;
const NEAR_BOTTOM_PX = 120;
/** How many of the newest messages a room draws first; the rest follow a frame later. */
const FIRST_ROWS = 30;

function merge(list: Row[], incoming: ChatMessage[], fresh = false): Row[] {
  if (!incoming.length) return list;
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) {
    const was = byId.get(m.id);
    byId.set(m.id, { ...m, fresh: was ? was.fresh : fresh });
  }
  return [...byId.values()].sort((a, b) => {
    if (a.pending !== b.pending) return a.pending ? 1 : -1;
    return a.seq - b.seq;
  });
}

/** A message's reactions with mine added or taken off. */
function withReaction(
  reactions: ChatMessage["reactions"],
  emoji: string,
  me: string,
  on: boolean,
): ChatMessage["reactions"] {
  const existing = reactions.find((x) => x.emoji === emoji);
  if (!!existing?.users.includes(me) === on) return reactions;
  if (!existing) return [...reactions, { emoji, count: 1, users: [me] }];
  return reactions
    .map((x) =>
      x.emoji === emoji
        ? {
            ...x,
            count: x.count + (on ? 1 : -1),
            users: on ? [...x.users, me] : x.users.filter((u) => u !== me),
          }
        : x,
    )
    .filter((x) => x.count > 0);
}

export function RoomView({ roomId, focusId }: { roomId: string; focusId?: string | null }) {
  const chat = useChat();
  const { user } = useWorkspace();
  const me = user.id;
  const router = useChatRouter();
  const { toast } = useToast();
  const confirm = useConfirm();
  const known = chat.room(roomId);
  const [room, setRoom] = useState<ChatRoomSummary | null>(known ?? null);
  const [missing, setMissing] = useState(false);
  // A room seen a moment ago (or reached by the pointer) opens with its messages already there.
  const seen = useRef(focusId ? null : cachedMessages(roomId));
  const [rows, setRows] = useState<Row[]>(() => (seen.current?.messages as Row[]) ?? []);
  const [hasOlder, setHasOlder] = useState(() => seen.current?.hasOlder ?? false);
  const [hasNewer, setHasNewer] = useState(false);
  const [loaded, setLoaded] = useState(() => !!seen.current);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  // Replies ping whoever wrote the message unless switched off (and, for an agent, wake it).
  const [replyPing, setReplyPing] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [thinking, setThinking] = useState<Record<string, string>>({});
  // What each working agent is doing ("Searching the workspace for …"), when it says.
  const [activity, setActivity] = useState<Record<string, string>>({});
  // People a message just named who aren't in the room (so weren't told), until handled.
  const [outside, setOutside] = useState<string[]>([]);
  const [panel, setPanel] = useState<PanelKind | null>(null);
  const [dialog, setDialog] = useState<
    "settings" | "people" | "agents" | "automations" | "background" | null
  >(null);
  // Private answers from automations, shown in the timeline to this person only.
  const [whispers, setWhispers] = useState<ChatWhisper[]>([]);
  const freshWhispers = useRef(new Set<string>());
  const [atBottom, setAtBottom] = useState(true);
  // Older loaded messages are drawn once the newest are on screen (this view is one room's: it
  // is keyed by the room's id).
  const [allDrawn, setAllDrawn] = useState(false);
  const [newBelow, setNewBelow] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;
  const hasNewerRef = useRef(false);
  hasNewerRef.current = hasNewer;
  const atBottomRef = useRef(true);
  atBottomRef.current = atBottom;
  const awaitingAgents = useRef(0);
  // Where "new" starts: what was read when the room was opened. It stays put while you read.
  const [readMark, setReadMark] = useState<number | null>(known ? known.lastReadSeq : null);

  // The room as the store knows it wins (it is kept fresh by the unread stream).
  useEffect(() => {
    if (known) setRoom((prev) => (prev && prev === known ? prev : known));
  }, [known]);

  const lastSeq = useCallback(() => {
    for (let i = rowsRef.current.length - 1; i >= 0; i--)
      if (!rowsRef.current[i]!.pending) return rowsRef.current[i]!.seq;
    return 0;
  }, []);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiGet<{ room: ChatRoomSummary }>(`/api/chat/rooms/${roomId}`);
      setRoom(res.room);
      chat.upsertRoom(res.room);
      return res.room;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        setMissing(true);
        chat.dropRoom(roomId);
      }
      return null;
    }
  }, [roomId, chat.upsertRoom, chat.dropRoom]);

  const applyPage = useCallback(
    (page: ChatMessagesPage, fresh = false) => {
      chat.learn(page);
      setRows((prev) => merge(prev, page.messages, fresh));
    },
    [chat.learn],
  );

  // ----- Opening the room ---------------------------------------------------------------------
  useEffect(() => {
    let live = true;
    // Mounted per room (key={roomId}), so the first run keeps what the cache drew.
    if (!seen.current) {
      setRows([]);
      setLoaded(false);
    }
    seen.current = null;
    setMissing(false);
    setReplyTo(null);
    setEditing(null);
    setPanel(null);
    setThinking({});
    setActivity({});
    setWhispers([]);
    setOutside([]);
    setTyping({});
    setNewBelow(0);
    unreadHold.current = null;
    setReadMark(chat.room(roomId)?.lastReadSeq ?? null);
    chat.setActiveRoom(roomId);
    void loadSummary().then((r) => {
      if (live && r) setReadMark((mark) => mark ?? r.lastReadSeq);
    });
    void apiGet<{ agents: { id: string; name: string; icon: string | null }[] }>(
      `/api/chat/rooms/${roomId}/agents`,
    )
      .then((res) => chat.learn({ agents: Object.fromEntries(res.agents.map((a) => [a.id, a])) }))
      .catch(() => {});
    const query = focusId ? `?around=${focusId}` : "";
    (focusId
      ? apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages${query}`)
      : loadNewestMessages(roomId)
    )
      .then((page) => {
        if (!live) return;
        chat.learn(page);
        // A page already on screen is only brought up to date, so nothing jumps.
        setRows((prev) =>
          merge(
            prev.filter((r) => r.pending || r.failed),
            page.messages,
          ),
        );
        setWhispers((page as ChatMessagesPage & { whispers?: ChatWhisper[] }).whispers ?? []);
        setHasOlder(page.hasOlder);
        setHasNewer(page.hasNewer);
        setLoaded(true);
        if (focusId) setHighlight(focusId);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setMissing(true);
        setLoaded(true);
      });
    return () => {
      live = false;
      chat.setActiveRoom(null);
    };
  }, [roomId, focusId]);

  // ----- Scrolling ----------------------------------------------------------------------------
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const firstScroll = useRef(true);
  useLayoutEffect(() => {
    if (!loaded) {
      firstScroll.current = true;
      return;
    }
    if (!firstScroll.current) return;
    firstScroll.current = false;
    if (focusId) {
      document.getElementById(`m-${focusId}`)?.scrollIntoView({ block: "center" });
      return;
    }
    // Opening on unread: start at the first new message, else at the bottom.
    const firstNew = rowsRef.current.find(
      (m) => readMark !== null && m.seq > readMark && m.authorId !== me,
    );
    const el = firstNew ? document.getElementById(`m-${firstNew.id}`) : null;
    if (el && scrollRef.current) {
      el.scrollIntoView({ block: "start" });
      scrollRef.current.scrollTop -= 48;
    } else scrollToBottom();
  }, [loaded, focusId, readMark, me, scrollToBottom]);

  // Draw the rest after the first frame, as work that gives way to typing and clicks. The list
  // grows above the reader, so what they're looking at stays put.
  useEffect(() => {
    if (!loaded || allDrawn) return;
    const frame = requestAnimationFrame(() => startTransition(() => setAllDrawn(true)));
    return () => cancelAnimationFrame(frame);
  }, [loaded, allDrawn]);

  // New rows stick to the bottom if you were there.
  const lastId = rows.at(-1)?.id;
  useLayoutEffect(() => {
    if (!loaded || firstScroll.current) return;
    if (atBottomRef.current) scrollToBottom(false);
  }, [lastId, loaded, scrollToBottom]);

  // Things that finish loading below the last message (a chess board, a picture) make the list
  // taller after it was scrolled, and a growing composer (more lines, a reply bar, pictures)
  // makes the view shorter; if you were at the bottom, stay there.
  const contentRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const content = contentRef.current;
    if (!loaded || !content || typeof ResizeObserver === "undefined") return;
    const view = scrollRef.current;
    let height = content.offsetHeight;
    let room = view?.clientHeight ?? 0;
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight;
      const visible = view?.clientHeight ?? 0;
      const hidden = next > height || visible < room;
      height = next;
      room = visible;
      if (hidden && atBottomRef.current && !firstScroll.current && !hasNewerRef.current) {
        scrollToBottom(false);
      }
    });
    observer.observe(content);
    if (view) observer.observe(view);
    return () => observer.disconnect();
  }, [loaded, scrollToBottom]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (bottom !== atBottomRef.current) setAtBottom(bottom);
    if (bottom) setNewBelow(0);
    // Scrolling away and back is a fresh read, so a mark-unread hold ends here.
    if (!bottom) unreadHold.current = null;
    if (el.scrollTop < 240 && allDrawn && hasOlder && !loadingOlder) void loadOlder();
    if (bottom && hasNewerRef.current) void loadNewer();
    if (loaded) markRead();
  };

  const loadOlder = async () => {
    const first = rowsRef.current.find((m) => !m.pending);
    if (!first) return;
    setLoadingOlder(true);
    const el = scrollRef.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const page = await apiGet<ChatMessagesPage>(
        `/api/chat/rooms/${roomId}/messages?before=${first.seq}`,
      );
      chat.learn(page);
      setRows((prev) => merge(prev, page.messages));
      setHasOlder(page.hasOlder);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before;
      });
    } catch {
    } finally {
      setLoadingOlder(false);
    }
  };

  const loadingNewer = useRef(false);
  const loadNewer = async () => {
    if (loadingNewer.current) return;
    loadingNewer.current = true;
    try {
      const page = await apiGet<ChatMessagesPage>(
        `/api/chat/rooms/${roomId}/messages?after=${lastSeq()}`,
      );
      applyPage(page);
      setHasNewer(page.hasNewer);
    } catch {
    } finally {
      loadingNewer.current = false;
    }
  };

  const jumpToPresent = useCallback(async () => {
    if (hasNewer) {
      const page = await apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages`);
      chat.learn(page);
      // Messages still being sent stay in view.
      setRows((prev) =>
        merge(
          prev.filter((r) => r.pending || r.failed),
          page.messages,
        ),
      );
      setHasOlder(page.hasOlder);
      setHasNewer(false);
      requestAnimationFrame(() => scrollToBottom());
    } else scrollToBottom();
    setNewBelow(0);
  }, [roomId, hasNewer, chat.learn, scrollToBottom]);

  // ----- Reading ------------------------------------------------------------------------------
  const readTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sentRead = useRef(0);
  // Set by "Mark unread": the last message seq at that moment. Reading waits until a newer message
  // arrives, or you scroll away and back, so the reread that follows the click doesn't undo it.
  const unreadHold = useRef<{ last: number } | null>(null);
  /** The newest message whose bottom edge is on screen: what's been read while scrolled up. */
  const visibleSeq = useCallback(() => {
    const box = scrollRef.current?.getBoundingClientRect();
    if (!box) return 0;
    let seen = 0;
    for (const m of rowsRef.current) {
      if (m.pending) continue;
      const el = document.getElementById(`m-${m.id}`);
      if (el && el.getBoundingClientRect().bottom <= box.bottom + 4) seen = Math.max(seen, m.seq);
    }
    return seen;
  }, []);

  /**
   * Tells the server what's been read. Reading counts wherever you are in the room, not only at
   * the bottom: whatever has scrolled into view is read. `everything` (Esc) marks the whole room.
   */
  const markRead = useCallback(
    (opts: { now?: boolean; everything?: boolean } = {}) => {
      clearTimeout(readTimer.current);
      const run = () => {
        if (document.visibilityState !== "visible") return;
        const current = chat.room(roomId);
        if (!current?.joined) return;
        if (opts.everything) unreadHold.current = null;
        const hold = unreadHold.current;
        if (hold) {
          if (lastSeq() <= hold.last) return;
          unreadHold.current = null;
        }
        const last = opts.everything ? Math.max(current.lastSeq, lastSeq()) : lastSeq();
        const seq = opts.everything
          ? last
          : atBottomRef.current && !hasNewerRef.current
            ? last
            : visibleSeq();
        if (!seq || seq <= sentRead.current) return;
        if (seq <= current.lastReadSeq && !current.unread && !current.mentions) return;
        const previous = sentRead.current;
        sentRead.current = seq;
        const all = seq >= Math.max(current.lastSeq, last);
        // Part way down: only what's now behind you stops counting.
        const readNow = rowsRef.current.filter(
          (m) => !m.pending && m.seq > current.lastReadSeq && m.seq <= seq && m.authorId !== me,
        ).length;
        chat.patchRoom(roomId, {
          lastReadSeq: Math.max(seq, current.lastReadSeq),
          unread: all ? 0 : Math.max(0, current.unread - readNow),
          mentions: all ? 0 : current.mentions,
        });
        apiPost(`/api/chat/rooms/${roomId}/read`, { seq }).catch(() => {
          // Not saved: let the next reread try again.
          if (sentRead.current === seq) sentRead.current = previous;
        });
      };
      if (opts.now) run();
      else readTimer.current = setTimeout(run, 600);
    },
    [roomId, lastSeq, visibleSeq, me, chat.room, chat.patchRoom],
  );

  useEffect(() => () => clearTimeout(readTimer.current), []);

  useEffect(() => {
    sentRead.current = 0;
  }, [roomId]);

  // Opening a room, new messages while you're at the bottom, or scrolling (onScroll) all read.
  useEffect(() => {
    if (loaded) markRead();
  }, [loaded, atBottom, lastId, markRead]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") markRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [markRead]);

  // Esc marks the whole room read, unless something else is using the key (a dialog, a menu,
  // an open picker) or has already handled it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')) return;
      markRead({ now: true, everything: true });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [markRead]);

  // ----- Live ---------------------------------------------------------------------------------
  const catchUp = useCallback(() => {
    if (hasNewerRef.current) return;
    void apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages?after=${lastSeq()}`)
      .then((page) => {
        if (page.messages.some((m) => m.agentId)) awaitingAgents.current = 0;
        applyPage(page, true);
        if (!atBottomRef.current)
          setNewBelow(
            (n) => n + page.messages.filter((m) => m.authorId !== me || m.agentId).length,
          );
      })
      .catch(() => {});
  }, [roomId, lastSeq, applyPage, me]);

  const onEvent = useCallback(
    (event: ChatRoomEvent) => {
      switch (event.t) {
        case "message": {
          chat.learn(event);
          if (hasNewerRef.current) return;
          const m = event.message;
          const gap = m.seq > lastSeq() + 1 && !rowsRef.current.some((r) => r.id === m.id);
          setRows((prev) => merge(prev, [m], true));
          if (gap) catchUp();
          if (m.agentId) {
            setThinking((prev) => {
              const { [m.agentId!]: _done, ...rest } = prev;
              return rest;
            });
            setActivity((prev) => {
              const { [m.agentId!]: _done, ...rest } = prev;
              return rest;
            });
            awaitingAgents.current = 0;
          }
          setTyping((prev) => {
            if (!prev[m.authorId]) return prev;
            const { [m.authorId]: _gone, ...rest } = prev;
            return rest;
          });
          if (!atBottomRef.current && m.authorId !== me) setNewBelow((n) => n + 1);
          // Joins, leaves, renames and agents coming and going all post a system line: the
          // header (member count, name, topic) follows them.
          if (m.kind === "system") void loadSummary();
          chat.patchRoom(roomId, {
            lastSeq: Math.max(m.seq, chat.room(roomId)?.lastSeq ?? 0),
            lastMessageAt: m.createdAt,
          });
          return;
        }
        case "edit":
          chat.learn({});
          setRows((prev) =>
            prev.map((r) => (r.id === event.message.id ? { ...r, ...event.message } : r)),
          );
          return;
        case "delete":
          setRows((prev) =>
            prev.map((r) =>
              r.id === event.id
                ? { ...r, deleted: true, body: "", reactions: [], pinnedAt: null }
                : r,
            ),
          );
          return;
        case "reactions":
          setRows((prev) =>
            prev.map((r) => (r.id === event.id ? { ...r, reactions: event.reactions } : r)),
          );
          return;
        case "pin":
          setRows((prev) =>
            prev.map((r) => (r.id === event.id ? { ...r, pinnedAt: event.pinnedAt } : r)),
          );
          return;
        case "room":
          void loadSummary();
          return;
        case "chess":
          // A game in this room moved on: every card showing it redraws.
          chat.learn({ people: event.people });
          receiveGame(event.game);
          return;
        case "agent":
          setThinking((prev) => {
            if (event.state === "thinking")
              return { ...prev, [event.agentId]: event.replyTo ?? "" };
            const { [event.agentId]: _done, ...rest } = prev;
            return rest;
          });
          setActivity((prev) => {
            if (event.state === "thinking" && event.activity)
              return { ...prev, [event.agentId]: event.activity };
            if (event.state === "thinking" || !prev[event.agentId]) return prev;
            const { [event.agentId]: _done, ...rest } = prev;
            return rest;
          });
          if (event.state === "done") catchUp();
          return;
        case "typing":
          setTyping((prev) => ({ ...prev, [event.userId]: Date.now() + TYPING_SHOWN_MS }));
          return;
      }
    },
    [chat.learn, chat.patchRoom, chat.room, roomId, lastSeq, catchUp, loadSummary, me],
  );

  const modeRef = useRef<LiveMode>("alone");
  const live = useRoomLive({
    roomId,
    userId: me,
    ready: loaded && !missing,
    lastSeq,
    onEvent,
    onCatchUp: catchUp,
    onPage: (page) => {
      applyPage(page, true);
      if (page.messages.some((m) => m.agentId)) awaitingAgents.current = 0;
    },
    onRemoved: () => {
      setMissing(true);
      chat.dropRoom(roomId);
    },
  });
  modeRef.current = live.mode;

  // The unread stream noticed something here (it has no socket of its own to say so).
  useEffect(() => {
    const onNews = (event: Event) => {
      const detail = (event as CustomEvent<{ roomId: string; seq: number }>).detail;
      if (detail?.roomId === roomId && live.mode !== "socket" && detail.seq > lastSeq()) catchUp();
    };
    window.addEventListener(CHAT_NEWS_EVENT, onNews);
    return () => window.removeEventListener(CHAT_NEWS_EVENT, onNews);
  }, [roomId, live.mode, lastSeq, catchUp]);

  // Typing fades out on its own.
  useEffect(() => {
    const ids = Object.keys(typing);
    if (!ids.length) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setTyping((prev) => {
        const next = Object.fromEntries(Object.entries(prev).filter(([, until]) => until > now));
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [typing]);

  // Alone in the room after asking an agent: nobody's socket will bring the answer, so look for
  // it every couple of seconds until it comes (or two minutes pass).
  // The socket can close while an agent works (the other person left), so the mode is read at
  // each tick rather than once.
  const whispersRef = useRef<ChatWhisper[]>([]);
  whispersRef.current = whispers;
  /** Adds answers only this person sees; true if any were new. */
  const takeWhispers = useCallback((incoming: ChatWhisper[]) => {
    const have = new Set(whispersRef.current.map((w) => w.id));
    const added = incoming.filter((w) => !have.has(w.id));
    if (!added.length) return false;
    for (const w of added) freshWhispers.current.add(w.id);
    setWhispers((prev) =>
      [...prev, ...added.filter((w) => !prev.some((p) => p.id === w.id))].sort((x, y) =>
        x.createdAt.localeCompare(y.createdAt),
      ),
    );
    return true;
  }, []);

  const dismissWhisper = useCallback(
    (id: string) => {
      setWhispers((prev) => prev.filter((w) => w.id !== id));
      void apiDelete(`/api/chat/rooms/${roomId}/whispers?id=${id}`).catch(() => {});
    },
    [roomId],
  );

  // `privately`: the answer is for this person alone, so no socket will carry it; ask for it.
  const waitForAgents = useCallback(
    (privately = false) => {
      const started = Date.now();
      awaitingAgents.current = started;
      const stop = () => {
        if (awaitingAgents.current === started) awaitingAgents.current = 0;
        setThinking({});
        setActivity({});
      };
      const tick = () => {
        if (awaitingAgents.current !== started || Date.now() - started > AGENT_WAIT_MS) {
          if (awaitingAgents.current === started) setThinking({});
          return;
        }
        if (privately) {
          apiGet<{ whispers: ChatWhisper[] }>(`/api/chat/rooms/${roomId}/whispers`)
            .then((res) => {
              if (awaitingAgents.current !== started) return;
              if (takeWhispers(res.whispers)) {
                stop();
                requestAnimationFrame(() => scrollToBottom(true));
              }
            })
            .catch(() => {});
        } else if (modeRef.current !== "socket") {
          catchUp();
          // Without a socket nobody says what the agent is up to; ask.
          apiGet<{ thinking: ChatThinking[] }>(`/api/chat/rooms/${roomId}/thinking`)
            .then((res) => {
              if (awaitingAgents.current !== started) return;
              setActivity(
                Object.fromEntries(
                  res.thinking.filter((t) => t.activity).map((t) => [t.agentId, t.activity!]),
                ),
              );
              // The bot gave up without answering (its run is cleared when it finishes).
              if (Date.now() - started > 6000 && !res.thinking.some((t) => t.agentId === "bot"))
                setThinking((prev) => {
                  if (!("bot" in prev)) return prev;
                  const { bot: _gone, ...rest } = prev;
                  return rest;
                });
            })
            .catch(() => {});
        }
        setTimeout(tick, 2500);
      };
      setTimeout(tick, 2500);
    },
    [catchUp, roomId, takeWhispers, scrollToBottom],
  );

  // Opened (or reloaded) while an agent was still working on a reply: show it thinking, and
  // watch for the answer as if this person had just asked.
  const seededThinking = useRef<string | null>(null);
  useEffect(() => {
    if (!room?.thinking || seededThinking.current === roomId) return;
    seededThinking.current = roomId;
    if (!room.thinking.length) return;
    setThinking((prev) => ({
      ...Object.fromEntries(room.thinking!.map((t) => [t.agentId, t.replyTo])),
      ...prev,
    }));
    setActivity((prev) => ({
      ...Object.fromEntries(
        room.thinking!.filter((t) => t.activity).map((t) => [t.agentId, t.activity!]),
      ),
      ...prev,
    }));
    waitForAgents();
  }, [room, roomId, waitForAgents]);

  // ----- Sending ------------------------------------------------------------------------------
  const send = useCallback(
    async (body: string, retryId?: string) => {
      const id = retryId ?? newId();
      const reply = retryId
        ? (rowsRef.current.find((r) => r.id === retryId)?.replyTo ?? null)
        : replyTo
          ? {
              id: replyTo.id,
              seq: replyTo.seq,
              authorId: replyTo.authorId,
              agentId: replyTo.agentId,
              excerpt: replyTo.body.slice(0, 200),
              deleted: false,
              ping: replyPing,
            }
          : null;
      const optimistic: Row = {
        id,
        roomId,
        seq: Number.MAX_SAFE_INTEGER,
        authorId: me,
        agentId: null,
        kind: "text",
        body,
        replyTo: reply,
        createdAt: new Date().toISOString(),
        editedAt: null,
        deleted: false,
        pinnedAt: null,
        reactions: [],
        pending: true,
        // Your own words appear at once, without the rise that marks arrivals.
        fresh: false,
      };
      setRows((prev) => [...prev.filter((r) => r.id !== id), optimistic]);
      // Viewing an old window drops live messages, so a new one would land under a gap: go to the
      // present. Not awaited: the optimistic row is already in view (jumpToPresent keeps pending and
      // failed rows), and the POST below shouldn't wait on the GET.
      if (!retryId && hasNewerRef.current) void jumpToPresent().catch(() => {});
      setReplyTo(null);
      setAtBottom(true);
      requestAnimationFrame(() => scrollToBottom());
      try {
        const res = await apiPost<{
          message: ChatMessage;
          woken: string[];
          whispers?: ChatWhisper[];
          privateWait?: boolean;
          notInRoom?: string[];
          people: ChatMessagesPage["people"];
          agents: ChatMessagesPage["agents"];
        }>(`/api/chat/rooms/${roomId}/messages`, {
          body,
          replyTo: reply?.id ?? null,
          ping: reply?.ping !== false,
          id,
        });
        chat.learn(res);
        setRows((prev) =>
          merge(
            prev.filter((r) => r.id !== id),
            [res.message],
          ),
        );
        const current = chat.room(roomId);
        chat.patchRoom(roomId, {
          lastSeq: res.message.seq,
          lastReadSeq: res.message.seq,
          lastMessageAt: res.message.createdAt,
          unread: 0,
          mentions: 0,
          joined: true,
          hidden: false,
        });
        sentRead.current = res.message.seq;
        if (current && !current.joined) void loadSummary();
        setOutside(res.notInRoom ?? []);
        if (res.whispers?.length) {
          takeWhispers(res.whispers);
          requestAnimationFrame(() => scrollToBottom(true));
        }
        if (res.woken.length) {
          setThinking((prev) => ({
            ...prev,
            ...Object.fromEntries(res.woken.map((a) => [a, res.message.id])),
          }));
          waitForAgents(!!res.privateWait && res.woken.every((a) => a === "bot"));
        }
      } catch (e) {
        setRows((prev) => prev.map((r) => (r.id === id ? { ...r, failed: true } : r)));
        toast(e instanceof ApiError ? e.message : "Couldn’t send that message", { tone: "error" });
      }
    },
    [
      roomId,
      me,
      replyTo,
      replyPing,
      chat,
      scrollToBottom,
      toast,
      waitForAgents,
      takeWhispers,
      loadSummary,
      jumpToPresent,
    ],
  );

  const reactTurns = useRef(new Map<string, number>());

  const remove = useCallback(
    async (m: ChatMessage) => {
      if (
        !(await confirm({
          title: "Delete this message?",
          description: "It’s gone for everyone in the conversation.",
        }))
      )
        return;
      const before = rowsRef.current.find((r) => r.id === m.id);
      setRows((prev) =>
        prev.map((r) =>
          r.id === m.id ? { ...r, deleted: true, body: "", reactions: [], pinnedAt: null } : r,
        ),
      );
      apiDelete(`/api/chat/rooms/${roomId}/messages/${m.id}`).catch((e) => {
        if (before)
          setRows((prev) =>
            prev.map((r) =>
              r.id === m.id
                ? {
                    ...r,
                    deleted: before.deleted,
                    body: before.body,
                    reactions: before.reactions,
                    pinnedAt: before.pinnedAt,
                  }
                : r,
            ),
          );
        toast(e instanceof ApiError ? e.message : "Couldn’t delete that", { tone: "error" });
      });
    },
    [roomId, confirm, toast],
  );

  const actions = useMemo<MessageActions>(
    () => ({
      reply: (m) => {
        setReplyTo(m);
        setReplyPing(true);
        setEditing(null);
        composerRef.current?.focus();
      },
      edit: (m) => {
        setEditing(m?.id ?? null);
        if (!m) requestAnimationFrame(() => composerRef.current?.focus());
      },
      save: (m, body) => {
        setEditing(null);
        // Saved empty: that's deleting it, which asks first (and the question takes the focus).
        if (!body.trim()) return void remove(m);
        requestAnimationFrame(() => composerRef.current?.focus());
        if (body === m.body) return;
        const before = m.body;
        setRows((prev) =>
          prev.map((r) => (r.id === m.id ? { ...r, body, editedAt: new Date().toISOString() } : r)),
        );
        apiPatch<{ message: ChatMessage }>(`/api/chat/rooms/${roomId}/messages/${m.id}`, { body })
          .then((res) =>
            setRows((prev) => prev.map((r) => (r.id === m.id ? { ...r, ...res.message } : r))),
          )
          .catch((e) => {
            setRows((prev) => prev.map((r) => (r.id === m.id ? { ...r, body: before } : r)));
            toast(e instanceof ApiError ? e.message : "Couldn’t save that", { tone: "error" });
          });
      },
      react: (m, emoji, on) => {
        setRows((prev) =>
          prev.map((r) =>
            r.id === m.id ? { ...r, reactions: withReaction(r.reactions, emoji, me, on) } : r,
          ),
        );
        // Quick clicks overlap: only the newest answer may redraw, or an older one flickers back.
        const turn = (reactTurns.current.get(m.id) ?? 0) + 1;
        reactTurns.current.set(m.id, turn);
        apiPost<{ reactions: ChatMessage["reactions"] }>(
          `/api/chat/rooms/${roomId}/messages/${m.id}/reactions`,
          { emoji, on },
        )
          .then((res) => {
            if (reactTurns.current.get(m.id) !== turn) return;
            setRows((prev) =>
              prev.map((r) => (r.id === m.id ? { ...r, reactions: res.reactions } : r)),
            );
          })
          .catch((e) => {
            setRows((prev) =>
              prev.map((r) =>
                r.id === m.id ? { ...r, reactions: withReaction(r.reactions, emoji, me, !on) } : r,
              ),
            );
            toast(e instanceof ApiError ? e.message : "Couldn’t react", { tone: "error" });
          });
      },
      pin: (m, pinned) => {
        const before = rowsRef.current.find((r) => r.id === m.id)?.pinnedAt ?? m.pinnedAt;
        setRows((prev) =>
          prev.map((r) =>
            r.id === m.id ? { ...r, pinnedAt: pinned ? new Date().toISOString() : null } : r,
          ),
        );
        apiPost(`/api/chat/rooms/${roomId}/messages/${m.id}/pin`, { pinned }).catch((e) => {
          setRows((prev) => prev.map((r) => (r.id === m.id ? { ...r, pinnedAt: before } : r)));
          toast(e instanceof ApiError ? e.message : "Couldn’t pin that", { tone: "error" });
        });
      },
      remove,
      discard: (m) => setRows((prev) => prev.filter((r) => r.id !== m.id)),
      markUnread: (m) => {
        const seq = m.seq;
        const current = chat.room(roomId);
        const last = current?.lastSeq ?? lastSeq();
        clearTimeout(readTimer.current);
        unreadHold.current = { last: lastSeq() };
        sentRead.current = seq - 1;
        chat.patchRoom(roomId, { lastReadSeq: seq - 1, unread: Math.max(1, last - seq + 1) });
        setReadMark(seq - 1);
        void apiPost(`/api/chat/rooms/${roomId}/read`, { seq, unread: true }).catch(() => {});
      },
      jump: (messageId) => {
        const el = document.getElementById(`m-${messageId}`);
        if (el) {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
          setHighlight(null);
          requestAnimationFrame(() => setHighlight(messageId));
          return;
        }
        router.push(chat.href(roomId, messageId));
      },
      copyLink: (m) => {
        void navigator.clipboard?.writeText(`${location.origin}${chat.href(roomId, m.id)}`);
        toast("Link copied");
      },
      quote: (m) => {
        const words = toDisplay(m.body, {
          person: (id) => chat.people[id]?.name,
          agent: (id) => chat.agents[id]?.name,
          room: (id) => chat.room(id)?.name ?? undefined,
          page: (id) => knownPageTitle(id),
        }).text;
        const quoted = words
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n");
        composerRef.current?.insert(`${quoted}\n`);
      },
    }),
    [roomId, me, chat, toast, remove, router, lastSeq],
  );

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2400);
    return () => clearTimeout(timer);
  }, [highlight]);

  const editLast = () => {
    const mine = [...rowsRef.current]
      .reverse()
      .find(
        (r) =>
          r.authorId === me &&
          !r.agentId &&
          r.kind === "text" &&
          !r.deleted &&
          !r.pending &&
          !parseActivityBody(r.body),
      );
    if (mine) setEditing(mine.id);
  };

  // Opening a room puts the caret in its composer, as chat apps do, unless you're on a touch
  // screen (where it would raise the keyboard) or typing somewhere else already.
  const canWrite = !!room?.joined && !!room.canPost;
  useEffect(() => {
    if (!canWrite || window.matchMedia("(pointer: coarse)").matches) return;
    const timer = setTimeout(() => {
      const el = document.activeElement as HTMLElement | null;
      const busy =
        el &&
        (el.matches("input, textarea, select, [contenteditable='true']") ||
          el.closest("[role='dialog']"));
      if (!busy) composerRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [canWrite]);

  const [joining, setJoining] = useState(false);
  const join = async () => {
    setJoining(true);
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>(`/api/chat/rooms/${roomId}/join`);
      setRoom(res.room);
      chat.upsertRoom(res.room);
      catchUp();
      composerRef.current?.focus();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t join", { tone: "error" });
    } finally {
      setJoining(false);
    }
  };

  // ----- Drawing ------------------------------------------------------------------------------
  const label = room ? roomLabel(room) : "";
  const title = room ? (room.kind === "channel" ? `#${label}` : label) : "Easel Chat";
  const partner = room?.kind === "dm" ? room.members[0] : undefined;
  const dmPartner = partner ? { ...partner, ...chat.people[partner.id] } : null;
  useEffect(() => {
    if (room) document.title = `${title} · Easel Chat`;
  }, [room, title]);

  // Where each private answer sits: after the last message at or before its place in the room.
  const whispersAfter = useMemo(() => {
    const map = new Map<string, ChatWhisper[]>();
    if (!whispers.length) return map;
    const settled = rows.filter((r) => !r.pending);
    for (const w of whispers) {
      let at: Row | undefined;
      for (const r of settled) if (r.seq <= w.afterSeq) at = r;
      // Before the loaded window, or after it while an older window is open: not on screen.
      if (!at) {
        if (hasOlder || !settled.length) continue;
        at = settled[0];
      } else if (hasNewer && at === settled.at(-1) && w.afterSeq > at.seq) continue;
      map.set(at!.id, [...(map.get(at!.id) ?? []), w]);
    }
    return map;
  }, [whispers, rows, hasOlder, hasNewer]);
  if (missing)
    return (
      <>
        <PageChrome
          breadcrumbs={[{ id: "chat", title: "Easel Chat", href: chat.href() }]}
          meta={null}
        />
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          <div className="text-[16px] font-semibold">This conversation isn’t here</div>
          <p className="max-w-[340px] text-[14px] text-[var(--text-secondary)]">
            It may be private, archived, or you may have left it.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => router.push(chat.href())}
          >
            Back to Easel Chat
          </Button>
        </div>
      </>
    );

  const typingNames = Object.keys(typing)
    .filter((id) => id !== me)
    .map((id) => chat.people[id]?.name?.split(/\s+/)[0] ?? "Someone");
  const thinkingAgents = Object.keys(thinking)
    .map((id) => chat.agents[id])
    .filter(Boolean);
  // The first frame: the newest messages, or everything from the one being opened on.
  const unreadAt =
    readMark === null ? -1 : rows.findIndex((m) => m.seq > readMark && m.authorId !== me);
  const drawFrom =
    allDrawn || focusId
      ? 0
      : Math.max(0, Math.min(rows.length - FIRST_ROWS, unreadAt < 0 ? rows.length : unreadAt));
  const readers = live.readers
    .map((id) => chat.people[id])
    .filter((p): p is NonNullable<typeof p> => !!p);
  // For the composer's @ list: who's in the room now, then whoever spoke last, newest first.
  const active = [
    ...new Set([
      ...live.readers,
      ...Object.keys(typing),
      ...rows
        .slice(-80)
        .reverse()
        .flatMap((r) => (r.agentId ? [r.agentId] : r.kind === "text" ? [r.authorId] : [])),
    ]),
  ];
  const canBroadcast = {
    here: !!room && room.kind !== "dm",
    channel:
      !!room &&
      room.kind !== "dm" &&
      (room.kind !== "channel" || room.canManage || room.memberCount <= 20),
  };
  const outsidePeople = outside
    .map((id) => chat.people[id])
    .filter((p): p is NonNullable<typeof p> => !!p);
  const addOutside = async () => {
    const ids = outside;
    setOutside([]);
    try {
      await apiPost(`/api/chat/rooms/${roomId}/members`, { userIds: ids });
      void loadSummary();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t add them", { tone: "error" });
    }
  };
  const canPost = !!room?.canPost;
  const onActivityStarted = useCallback(
    (res: { message: ChatMessage } & Partial<ChatDirectory>) => {
      chat.learn(res);
      setRows((prev) =>
        merge(
          prev.filter((r) => r.id !== res.message.id),
          [res.message],
          true,
        ),
      );
      chat.patchRoom(roomId, {
        lastSeq: res.message.seq,
        lastReadSeq: res.message.seq,
        lastMessageAt: res.message.createdAt,
        unread: 0,
        mentions: 0,
        joined: true,
        hidden: false,
      });
      sentRead.current = res.message.seq;
      if (hasNewerRef.current) void jumpToPresent().catch(() => {});
      setAtBottom(true);
      requestAnimationFrame(() => scrollToBottom(true));
    },
    [chat, roomId, jumpToPresent, scrollToBottom],
  );
  const activityHost = useMemo(
    () => ({ roomId, canPlay: canWrite, onStarted: onActivityStarted }),
    [roomId, canWrite, onActivityStarted],
  );
  const canModerate = !!room && (room.canManage || room.kind !== "channel");
  const previewing = !!room && !room.joined && room.kind === "channel";
  const placeholder = room
    ? room.kind === "channel"
      ? `Message #${label}`
      : `Message ${label}`
    : "Message";

  return (
    <ActivityHostProvider value={activityHost}>
      <PageChrome
        breadcrumbs={[
          { id: "chat", title: "Easel Chat", href: chat.href() },
          ...(room ? [{ id: `chat:${room.id}`, title, href: chat.href(room.id) }] : []),
        ]}
        meta={null}
      />
      <div className="easel-chat-room flex h-full min-h-0">
        <section
          className={cn(
            "easel-chat-section flex min-w-0 flex-1 flex-col",
            room?.background && "has-backdrop",
          )}
        >
          {room?.background ? (
            <ChatBackdrop
              key={`${room.backgroundSource}${backdropKey(room.background)}`}
              background={room.background}
              src={roomBackdropSrc(room)}
            />
          ) : null}
          {/* Header */}
          <header className="easel-chat-header">
            {room ? (
              <>
                {room.kind === "dm" && dmPartner ? (
                  <ProfileTrigger person={dmPartner} side="bottom">
                    <button
                      type="button"
                      className="easel-hover flex min-w-0 max-w-[55%] shrink-0 items-center gap-2 rounded-[6px] px-1.5 py-1 hover:bg-[var(--bg-hover)]"
                    >
                      <RoomIcon room={room} size={18} className="text-[var(--text-secondary)]" />
                      <span className="truncate text-[15px] font-semibold">{label}</span>
                    </button>
                  </ProfileTrigger>
                ) : (
                  <button
                    type="button"
                    onClick={() => room.kind !== "dm" && setDialog("settings")}
                    className="easel-hover flex min-w-0 max-w-[55%] shrink-0 items-center gap-2 rounded-[6px] px-1.5 py-1 hover:bg-[var(--bg-hover)]"
                  >
                    <RoomIcon room={room} size={18} className="text-[var(--text-secondary)]" />
                    <span className="truncate text-[15px] font-semibold">{label}</span>
                  </button>
                )}
                {room.kind === "dm" && dmPartner?.status ? (
                  <StatusLine
                    status={dmPartner.status}
                    className="hidden min-w-0 border-l border-[var(--border)] pl-3 text-[13px] text-[var(--text-secondary)] md:inline-flex"
                  />
                ) : null}
                {room.topic ? (
                  <span className="hidden min-w-0 truncate border-l border-[var(--border)] pl-3 text-[13px] text-[var(--text-secondary)] md:block">
                    {room.topic}
                  </span>
                ) : null}
              </>
            ) : (
              <div className="h-5 w-40 animate-pulse rounded bg-[var(--bg-hover)]" />
            )}
            <div className="ml-auto flex shrink-0 items-center gap-0.5">
              {readers.length ? (
                <Tooltip
                  label={`${readers.map((p) => p.name.split(/\s+/)[0]).join(", ")} ${readers.length === 1 ? "is" : "are"} here`}
                >
                  <span className="easel-chat-readers mr-1.5">
                    <AvatarStack
                      users={readers.map((p) => ({
                        id: p.id,
                        name: p.name,
                        avatarUrl: p.avatarUrl,
                      }))}
                      size={20}
                      max={3}
                    />
                  </span>
                </Tooltip>
              ) : null}
              {room?.joined || room?.kind === "channel" ? (
                <HeaderButton label="Automations" onClick={() => setDialog("automations")}>
                  <Zap size={16} />
                </HeaderButton>
              ) : null}
              {room && room.kind !== "dm" ? (
                <HeaderButton
                  label="Agents"
                  onClick={() => setDialog("agents")}
                  active={room.agents.length > 0}
                >
                  <Sparkles size={16} />
                </HeaderButton>
              ) : null}
              <HeaderButton
                label="Pinned messages"
                onClick={() => setPanel((p) => (p === "pins" ? null : "pins"))}
                active={panel === "pins"}
              >
                <Pin size={16} />
              </HeaderButton>
              {room && room.kind !== "channel" && room.joined ? (
                <HeaderButton
                  label={room.kind === "dm" ? "Start a group" : "Add people"}
                  onClick={() => setDialog("people")}
                >
                  <UserPlus size={16} />
                </HeaderButton>
              ) : null}
              {room && room.kind !== "dm" ? (
                <HeaderButton
                  label="Members"
                  onClick={() => setPanel((p) => (p === "members" ? null : "members"))}
                  active={panel === "members"}
                >
                  <Users size={16} />
                  <span className="text-[12px] tabular-nums">{room.memberCount}</span>
                </HeaderButton>
              ) : null}
              <HeaderButton
                label="Search this conversation"
                onClick={() => setPanel((p) => (p === "search" ? null : "search"))}
                active={panel === "search"}
              >
                <Search size={16} />
              </HeaderButton>
              {room && (room.joined || room.canShareBackground) ? (
                <HeaderButton label="Chat background" onClick={() => setDialog("background")}>
                  <Palette
                    size={16}
                    className={room.background ? "text-[var(--accent-text)]" : undefined}
                  />
                </HeaderButton>
              ) : null}
              {room ? (
                <HeaderButton label="Settings" onClick={() => setDialog("settings")}>
                  {room.notify === "all" ? (
                    <Settings size={16} />
                  ) : (
                    <Bell size={16} className="opacity-60" />
                  )}
                </HeaderButton>
              ) : null}
            </div>
          </header>

          {/* History. Pictures dropped anywhere on it join the message being written. */}
          <div
            className="relative min-h-0 flex-1"
            onDragOver={(e) => {
              if (!canPost || !Array.from(e.dataTransfer.types).includes("Files")) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(e) => {
              if (!canPost || !e.dataTransfer.files.length) return;
              e.preventDefault();
              composerRef.current?.attach(Array.from(e.dataTransfer.files));
            }}
          >
            <div
              ref={scrollRef}
              onScroll={onScroll}
              className="easel-chat-scroll easel-scroll h-full overflow-y-auto"
            >
              <div ref={contentRef} className="flex min-h-full flex-col justify-end pb-3">
                {!loaded ? (
                  <HistorySkeleton />
                ) : (
                  <>
                    {hasOlder ? (
                      <div className="flex h-10 items-center justify-center text-[12px] text-[var(--text-tertiary)]">
                        {loadingOlder ? "Loading earlier messages…" : ""}
                      </div>
                    ) : room ? (
                      <RoomIntro
                        room={room}
                        onAddPeople={() => setDialog("people")}
                        onAgents={() => setDialog("agents")}
                        onSettings={() => setDialog("settings")}
                      />
                    ) : null}
                    {rows.map((m, i) => {
                      if (i < drawFrom) return null;
                      const prev = rows[i - 1];
                      const newDay =
                        !prev ||
                        new Date(prev.createdAt).toDateString() !==
                          new Date(m.createdAt).toDateString();
                      const firstNew =
                        readMark !== null &&
                        !m.pending &&
                        m.seq > readMark &&
                        (!prev || prev.seq <= readMark) &&
                        m.authorId !== me;
                      return (
                        <Fragment key={m.id}>
                          {newDay ? (
                            <div className="easel-chat-day" role="separator">
                              <span>{dayLabel(m.createdAt)}</span>
                            </div>
                          ) : null}
                          {firstNew ? (
                            <div
                              className="easel-chat-newline"
                              role="separator"
                              aria-label="New messages"
                            >
                              <span>New</span>
                            </div>
                          ) : null}
                          <MessageRow
                            message={m}
                            grouped={
                              !newDay &&
                              !firstNew &&
                              !(prev && whispersAfter.has(prev.id)) &&
                              continues(prev, m)
                            }
                            me={me}
                            canPost={canPost}
                            canModerate={canModerate}
                            editing={editing === m.id}
                            highlight={highlight === m.id}
                            fresh={!!m.fresh}
                            pending={m.pending}
                            failed={m.failed}
                            actions={actions}
                            onRetry={m.failed ? () => void send(m.body, m.id) : undefined}
                          />
                          {(whispersAfter.get(m.id) ?? []).map((w) => (
                            <WhisperRow
                              key={w.id}
                              whisper={w}
                              me={me}
                              fresh={freshWhispers.current.has(w.id)}
                              onDismiss={dismissWhisper}
                            />
                          ))}
                        </Fragment>
                      );
                    })}
                    {thinkingAgents.map((agent) => (
                      <div key={agent!.id} className="easel-chat-thinking">
                        <div className="easel-chat-gutter">
                          <AuthorAvatar agent={agent} working size={36} />
                        </div>
                        <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {agent!.name}
                          </span>
                          {activity[agent!.id] ? (
                            <span key={activity[agent!.id]} className="easel-chat-activity">
                              {activity[agent!.id]}
                            </span>
                          ) : (
                            "is thinking"
                          )}
                          <TypingDots />
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
            {!atBottom || hasNewer ? (
              <button
                type="button"
                onClick={() =>
                  void jumpToPresent().catch(() =>
                    toast("Couldn’t load the newest messages", { tone: "error" }),
                  )
                }
                className="easel-chat-jump"
              >
                <ArrowDown size={14} />
                {newBelow > 0
                  ? `${newBelow} new message${newBelow === 1 ? "" : "s"}`
                  : "Jump to present"}
              </button>
            ) : null}
          </div>

          {/* Composer */}
          <div className="easel-chat-foot">
            {previewing ? (
              <div className="easel-chat-preview">
                <span className="min-w-0 text-[14px] text-[var(--text-secondary)]">
                  You’re looking at <strong className="text-[var(--text-primary)]">#{label}</strong>
                  {room?.topic ? ` · ${room.topic}` : ""}
                </span>
                <Button variant="primary" size="sm" loading={joining} onClick={() => void join()}>
                  Join channel
                </Button>
              </div>
            ) : room && !room.canPost ? (
              <div className="easel-chat-preview justify-center text-[14px] text-[var(--text-secondary)]">
                {room.kind === "channel" ? (
                  <>
                    <Lock size={14} /> Only admins and the channel’s owners can post here
                  </>
                ) : (
                  "This conversation is archived"
                )}
              </div>
            ) : room ? (
              <>
                {outsidePeople.length ? (
                  <div className="easel-chat-outside" role="status">
                    <span className="min-w-0 flex-1">
                      <strong>
                        {outsidePeople.length === 1
                          ? outsidePeople[0]!.name
                          : `${outsidePeople
                              .slice(0, -1)
                              .map((p) => p.name)
                              .join(", ")} and ${outsidePeople[outsidePeople.length - 1]!.name}`}
                      </strong>{" "}
                      {outsidePeople.length === 1 ? "isn’t" : "aren’t"} in this conversation, so
                      they weren’t notified.
                    </span>
                    {room.kind !== "dm" && room.joined ? (
                      <Button size="sm" variant="outline" onClick={() => void addOutside()}>
                        {outsidePeople.length === 1 ? "Add them" : "Add them all"}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="subtle" onClick={() => setOutside([])}>
                      Dismiss
                    </Button>
                  </div>
                ) : null}
                <Composer
                  key={room.id}
                  ref={composerRef}
                  room={room}
                  me={me}
                  placeholder={placeholder}
                  replyTo={replyTo}
                  replyPing={replyPing}
                  onReplyPing={setReplyPing}
                  onCancelReply={() => setReplyTo(null)}
                  onSend={(body) => void send(body)}
                  onTyping={live.typing}
                  onEditLast={editLast}
                  active={active}
                  canBroadcast={canBroadcast}
                />
              </>
            ) : (
              // Holds the composer's place while the room loads, so nothing jumps.
              <div className="h-[46px] rounded-[10px] shadow-[inset_0_0_0_1px_var(--border)]" />
            )}
            <div className="easel-chat-status" aria-live="polite">
              {typingNames.length ? (
                <>
                  <TypingDots />
                  <span>
                    <strong>{typingNames.slice(0, 3).join(", ")}</strong>
                    {typingNames.length === 1 ? " is typing…" : " are typing…"}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </section>

        {panel && room ? (
          <RoomPanel
            kind={panel}
            room={room}
            onClose={() => setPanel(null)}
            onJump={(id) => actions.jump(id)}
            onAddPeople={() => setDialog("people")}
          />
        ) : null}
      </div>

      {room ? (
        <>
          <RoomSettingsDialog
            open={dialog === "settings"}
            onOpenChange={(o) => setDialog(o ? "settings" : null)}
            room={room}
            onChanged={(r) => {
              setRoom(r);
              chat.upsertRoom(r);
            }}
            onLeft={() => {
              chat.dropRoom(room.id);
              router.push(chat.href());
            }}
          />
          <AddPeopleDialog
            open={dialog === "people"}
            onOpenChange={(o) => setDialog(o ? "people" : null)}
            room={room}
            onAdded={(group) => {
              if (!group) return void loadSummary();
              chat.upsertRoom(group);
              router.push(chat.href(group.id));
            }}
          />
          <BackgroundDialog
            open={dialog === "background"}
            onOpenChange={(o) => setDialog(o ? "background" : null)}
            room={room}
            onChanged={loadSummary}
          />
          <AutomationsDialog
            open={dialog === "automations"}
            onOpenChange={(o) => setDialog(o ? "automations" : null)}
            room={room}
          />
          <AgentsDialog
            open={dialog === "agents"}
            onOpenChange={(o) => setDialog(o ? "agents" : null)}
            room={room}
            onChanged={() => void loadSummary()}
          />
        </>
      ) : null}
    </ActivityHostProvider>
  );
}

function HeaderButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn("easel-chat-headbtn", active && "is-active")}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function HistorySkeleton() {
  return (
    <div className="flex flex-col gap-5 px-5 py-4" aria-hidden>
      {[0.7, 0.45, 0.85, 0.35, 0.6].map((w, i) => (
        <div key={i} className="flex gap-3" style={{ animationDelay: `${i * 60}ms` }}>
          <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-[var(--bg-hover)]" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <div className="h-3 w-28 animate-pulse rounded bg-[var(--bg-hover)]" />
            <div
              className="h-3 animate-pulse rounded bg-[var(--bg-hover)]"
              style={{ width: `${w * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function RoomIntro({
  room,
  onAddPeople,
  onAgents,
  onSettings,
}: {
  room: ChatRoomSummary;
  onAddPeople: () => void;
  onAgents: () => void;
  onSettings: () => void;
}) {
  const label = roomLabel(room);
  const Glyph = room.visibility === "private" ? Lock : Hash;
  return (
    <div className="easel-chat-intro">
      <div className="easel-chat-intro-mark">
        {room.kind === "channel" ? (
          room.icon && !room.icon.startsWith("lucide:") ? (
            <span className="text-[30px] leading-none">{room.icon}</span>
          ) : (
            <Glyph size={30} />
          )
        ) : (
          <RoomIcon room={room} size={44} />
        )}
      </div>
      <h2 className="mt-3 text-[24px] font-bold tracking-[-0.01em] [text-wrap:balance]">
        {room.kind === "channel" ? `Welcome to #${label}` : label}
      </h2>
      <p className="mt-1 max-w-[520px] text-[14px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {room.kind === "channel"
          ? room.topic
            ? room.topic
            : `This is the very start of #${label}. ${room.visibility === "private" ? "Only people who are added can see it." : "Anyone in the workspace can find and join it."}`
          : room.kind === "dm"
            ? `This is the start of your conversation with ${label}. Only the two of you can see it.`
            : "This is the start of this group conversation. Only the people in it can see it."}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {room.joined ? (
          <Button variant="outline" size="sm" onClick={onAddPeople}>
            <UserPlus size={14} /> {room.kind === "dm" ? "Start a group" : "Add people"}
          </Button>
        ) : null}
        {room.kind !== "dm" ? (
          <Button variant="outline" size="sm" onClick={onAgents}>
            <Sparkles size={14} /> Bring in an agent
          </Button>
        ) : null}
        {room.kind === "channel" && room.canManage && !room.topic ? (
          <Button variant="outline" size="sm" onClick={onSettings}>
            Set a topic
          </Button>
        ) : null}
      </div>
    </div>
  );
}
