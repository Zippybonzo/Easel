"use client";

import {
  MAIL_HIDDEN_LINGER_MS,
  MAIL_PING_MS,
  mailReconnectDelay,
  mailSocketAwake,
} from "@/lib/mail/live";
import { markWsBlocked, onWsHealth, probeWebSocket, wsBlocked } from "@/lib/ws-health";
import type { MailEvent } from "@/server/mail/stream";
import { useEffect, useRef, useState } from "react";

/**
 * Listens on `/ws/mail`: the server says when mail arrives or changes, instead of the tab
 * asking. The socket is hibernatable on the server and kept alive with pings the runtime answers,
 * so an open tab costs the Durable Object nothing while nothing happens (docs/mail.md).
 *
 * On every (re)connect the handler is told to catch up, since anything sent while the socket
 * was down was missed. A tab hidden for a few minutes lets its socket go and catches up when it
 * is shown again. Returns whether the socket is open: without one (a network that blocks
 * WebSockets) the caller refreshes on its own timer.
 */
export function useMailStream(
  workspaceId: string,
  onEvent: (event: MailEvent | { kind: "connected" }) => void,
): boolean {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [live, setLive] = useState(false);

  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    setBlocked(wsBlocked());
    return onWsHealth(setBlocked);
  }, []);

  // Visible, or hidden only briefly: hold a socket. Hidden for longer: let it go.
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let hiddenSince: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const visible = document.visibilityState === "visible";
      clearTimeout(timer);
      hiddenSince = visible ? null : (hiddenSince ?? Date.now());
      const now = Date.now();
      const keep = mailSocketAwake({ visible, hiddenSince, now });
      setAwake(keep);
      // Still hidden but within the grace period: look again when it runs out.
      if (!visible && keep && hiddenSince !== null)
        timer = setTimeout(check, hiddenSince + MAIL_HIDDEN_LINGER_MS - now + 50);
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (typeof WebSocket === "undefined" || !workspaceId || blocked || !awake) return;
    let closed = false;
    let retry = 0;
    let coldFailures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (closed) return;
      let opened = false;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(
        `${protocol}//${location.host}/ws/mail?ws=${encodeURIComponent(workspaceId)}`,
      );
      const current = socket;
      current.onopen = () => {
        opened = true;
        retry = 0;
        coldFailures = 0;
        setLive(true);
        // Anything that happened while there was no socket (page load, hidden, a drop).
        handler.current({ kind: "connected" });
        clearInterval(ping);
        ping = setInterval(
          () => current.readyState === WebSocket.OPEN && current.send("ping"),
          MAIL_PING_MS,
        );
      };
      current.onmessage = (message) => {
        if (message.data === "pong") return;
        try {
          handler.current(JSON.parse(message.data as string) as MailEvent);
        } catch {
          // A frame we can't read is not worth a broken tab.
        }
      };
      current.onclose = () => {
        setLive(false);
        clearInterval(ping);
        if (closed) return;
        // Twice refused before ever opening: check whether this network lets sockets through
        // at all (the probe never touches a Durable Object).
        if (!opened && ++coldFailures === 2)
          void probeWebSocket().then((ok) => {
            if (!ok) markWsBlocked();
          });
        timer = setTimeout(connect, mailReconnectDelay(retry++));
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      socket?.close();
      setLive(false);
    };
  }, [workspaceId, blocked, awake]);

  return live;
}
