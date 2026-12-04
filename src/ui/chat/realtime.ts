"use client";

import type { ChatMessagesPage, ChatRoomEvent } from "@/lib/chat/types";
import { apiPost, workspaceHeaders } from "@/lib/fetcher";
import { onWsHealth, wsBlocked } from "@/lib/ws-health";
import { usePresence } from "@/ui/app/providers";
import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Live delivery for the room on screen, at the lowest cost that still feels live
 * (docs/chat.md):
 *
 * - With WebSockets, the room's Durable Object is connected only while workspace presence shows
 *   somebody else reading the same room (`chat:<roomId>`). Reading alone opens nothing; when a
 *   second person arrives both connect, and when they leave the socket closes after a moment.
 * - Without WebSockets (a network that blocks them), the room is polled: once every 45 seconds
 *   while alone (which is also how others learn you're here), every 3 seconds only while
 *   somebody else is in the room.
 */

export type LiveMode = "alone" | "socket" | "poll";

const LINGER_MS = 15_000;
const POLL_ALONE_MS = 45_000;
const POLL_TOGETHER_MS = 3_000;
const POLL_HIDDEN_MS = 15_000;
const TYPING_SEND_MS = 2_500;
/** How often a polling browser renews its place in workspace presence (it lasts 150 s). */
const ANNOUNCE_MS = 60_000;

export function useRoomLive(input: {
  roomId: string;
  userId: string;
  /** False until the first page is on screen, so catching up has somewhere to start from. */
  ready: boolean;
  lastSeq: () => number;
  onEvent: (event: ChatRoomEvent) => void;
  /** Fetch anything after the last message on screen (after a reconnect, say). */
  onCatchUp: () => void;
  onPage: (page: ChatMessagesPage) => void;
  onRemoved: () => void;
}): { mode: LiveMode; readers: string[]; typing: () => void; othersPolling: number } {
  const { roomId, userId, ready } = input;
  const handlers = useRef(input);
  handlers.current = input;
  const presence = usePresence();
  const place = `chat:${roomId}`;
  const here = useMemo(
    () => [
      ...new Set(
        presence.filter((p) => p.pageId === place && p.userId !== userId).map((p) => p.userId),
      ),
    ],
    [presence, place, userId],
  );
  const hereKey = here.join();

  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setBlocked(wsBlocked());
    return onWsHealth(setBlocked);
  }, []);

  // ----- Socket mode --------------------------------------------------------------------------
  const [socketPeers, setSocketPeers] = useState<string[]>([]);
  const [wantSocket, setWantSocket] = useState(false);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const lastTyping = useRef(0);

  useEffect(() => {
    if (blocked || !ready) {
      setWantSocket(false);
      return;
    }
    if (here.length || socketPeers.length) {
      setWantSocket(true);
      return;
    }
    const timer = setTimeout(() => setWantSocket(false), LINGER_MS);
    return () => clearTimeout(timer);
  }, [blocked, ready, hereKey, socketPeers.length]);

  useEffect(() => {
    if (!wantSocket) return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    const connect = () => {
      if (closed) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${location.host}/ws/chat/${roomId}`);
      socketRef.current = socket;
      socket.onopen = () => {
        retry = 0;
        setConnected(true);
        // Anything written between the page loading and the socket opening.
        handlers.current.onCatchUp();
        clearInterval(ping);
        ping = setInterval(
          () => socket.readyState === WebSocket.OPEN && socket.send("ping"),
          30_000,
        );
      };
      socket.onmessage = (message) => {
        if (message.data === "pong") return;
        try {
          const event = JSON.parse(message.data as string) as ChatRoomEvent;
          if (event.t === "peers") setSocketPeers(event.users.filter((id) => id !== userId));
          else handlers.current.onEvent(event);
        } catch {}
      };
      socket.onclose = (event) => {
        setConnected(false);
        setSocketPeers([]);
        clearInterval(ping);
        if (closed) return;
        if (event.code === 4003) {
          handlers.current.onRemoved();
          return;
        }
        // 4000: the room's rules changed; reconnecting re-checks access straight away.
        retry++;
        timer = setTimeout(
          connect,
          event.code === 4000 ? 300 : Math.min(30_000, 1000 * 2 ** retry),
        );
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      socketRef.current?.close();
      socketRef.current = null;
      setConnected(false);
      setSocketPeers([]);
    };
  }, [wantSocket, roomId, userId]);

  // ----- Poll mode ----------------------------------------------------------------------------
  const [pollOthers, setPollOthers] = useState(0);
  useEffect(() => {
    if (!blocked || !ready) return;
    const client = 1 + Math.floor(Math.random() * 2 ** 30);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let others = 0;
    let announced = 0;
    const tick = async () => {
      try {
        // Now and then the poll also puts us in workspace presence, so people with sockets see
        // us here and join the room live, which makes this poll fast too.
        const announce = Date.now() - announced >= ANNOUNCE_MS;
        const res = await apiPost<{
          others: number;
          lastSeq: number;
          page: ChatMessagesPage | null;
        }>(`/api/chat/rooms/${roomId}/poll`, {
          client,
          after: handlers.current.lastSeq(),
          ...(announce ? { announce: true } : {}),
        });
        if (announce) announced = Date.now();
        if (stopped) return;
        others = res.others;
        setPollOthers(res.others);
        if (res.page) handlers.current.onPage(res.page);
      } catch (e) {
        if ((e as { status?: number })?.status === 404) {
          handlers.current.onRemoved();
          return;
        }
      }
      if (stopped) return;
      const visible = document.visibilityState === "visible";
      timer = setTimeout(
        tick,
        others > 0 ? (visible ? POLL_TOGETHER_MS : POLL_HIDDEN_MS) : POLL_ALONE_MS,
      );
    };
    void tick();
    const onVisible = () => {
      if (document.visibilityState === "visible" && others > 0) {
        clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      // Say goodbye, so others stop polling quickly rather than when this row goes stale.
      void fetch(`/api/chat/rooms/${roomId}/poll`, {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json", ...workspaceHeaders() },
        body: JSON.stringify({ client, after: 0, leave: true }),
      }).catch(() => {});
    };
  }, [blocked, ready, roomId]);

  const mode: LiveMode = blocked ? "poll" : connected ? "socket" : "alone";
  const readers = useMemo(() => {
    if (blocked) return [];
    return [...new Set([...here, ...socketPeers])];
  }, [blocked, hereKey, socketPeers]);

  const typing = () => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (now - lastTyping.current < TYPING_SEND_MS) return;
    lastTyping.current = now;
    socket.send(JSON.stringify({ t: "typing" }));
  };

  return { mode, readers, typing, othersPolling: pollOthers };
}
