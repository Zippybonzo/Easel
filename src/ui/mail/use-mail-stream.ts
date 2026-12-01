"use client";

import type { MailEvent } from "@/server/mail/stream";
import { useEffect, useRef } from "react";

/**
 * Listens to /api/mail/stream: the server says when mail arrives or changes, instead of the
 * tab asking. EventSource reconnects by itself; on every (re)connect the handler is told to
 * catch up, since anything sent while the connection was down was missed.
 */
export function useMailStream(
  workspaceId: string,
  onEvent: (event: MailEvent | { kind: "connected" }) => void,
): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (typeof EventSource === "undefined" || !workspaceId) return;
    const source = new EventSource(`/api/mail/stream?ws=${encodeURIComponent(workspaceId)}`);
    let opened = false;
    source.onopen = () => {
      // The first open is the page load; a later one is a reconnect and may have missed mail.
      if (opened) handler.current({ kind: "connected" });
      opened = true;
    };
    source.onmessage = (message) => {
      try {
        handler.current(JSON.parse(message.data) as MailEvent);
      } catch {
        // A frame we can't read is not worth a broken tab.
      }
    };
    return () => source.close();
  }, [workspaceId]);
}
