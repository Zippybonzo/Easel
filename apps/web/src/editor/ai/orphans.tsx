"use client";

import { AiMark } from "@/ui/ai";
import { Check, X } from "@/ui/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Awareness } from "y-protocols/awareness";
import { undoBoundary } from "../insert-lines";
import { liveView } from "../live-view";
import { type AiAwareness, clearPending, pendingSessions, removePending } from "./live";
import { setAiOrphans } from "./plugin";

/**
 * AI text nobody is deciding about any more: its writer closed the tab, lost the connection
 * or moved on mid-answer. It stays marked, and anyone who can edit the page gets a small chip
 * under it to keep it (clear the marking) or remove it. Text whose writer is still here is
 * theirs to settle, so it gets no chip.
 */

type Orphan = { key: string; blockId: string };

function ownedKeys(awareness: Awareness | null): Set<string> {
  const keys = new Set<string>();
  if (!awareness) return keys;
  for (const state of awareness.getStates().values()) {
    const ai = (state as { ai?: AiAwareness | null }).ai;
    if (ai?.key) keys.add(ai.key);
  }
  return keys;
}

export function PendingOrphans({
  editor,
  awareness,
  readOnly,
}: {
  editor: any;
  awareness: Awareness | null;
  readOnly: boolean;
}) {
  const [orphans, setOrphans] = useState<Orphan[]>([]);
  const hosts = useRef(new Map<string, HTMLElement>());

  const scan = useCallback(() => {
    const view = liveView(editor);
    if (!view || readOnly) return setOrphans((prev) => (prev.length ? [] : prev));
    const owned = ownedKeys(awareness);
    const next: Orphan[] = [];
    for (const session of pendingSessions(view.state.doc).values()) {
      if (owned.has(session.key)) continue;
      const blockId = session.blockIds[session.blockIds.length - 1];
      if (blockId) next.push({ key: session.key, blockId });
    }
    setOrphans((prev) =>
      prev.length === next.length &&
      prev.every((o, i) => o.key === next[i]?.key && o.blockId === next[i]?.blockId)
        ? prev
        : next,
    );
  }, [editor, awareness, readOnly]);

  // Cheap enough to run after edits settle; pending text is rare.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const later = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        scan();
      }, 400);
    };
    scan();
    const offChange = editor.onChange?.(later);
    awareness?.on("change", later);
    return () => {
      if (timer) clearTimeout(timer);
      offChange?.();
      awareness?.off("change", later);
    };
  }, [editor, awareness, scan]);

  const hostFor = useCallback((key: string) => {
    let host = hosts.current.get(key);
    if (!host) {
      host = document.createElement("div");
      host.className = "ai-host";
      host.contentEditable = "false";
      host.setAttribute("data-inline-composer", "");
      hosts.current.set(key, host);
    }
    return host;
  }, []);

  useEffect(() => {
    const view = liveView(editor);
    if (!view) return;
    setAiOrphans(
      view,
      orphans.map((o) => ({ ...o, host: hostFor(o.key) })),
    );
  }, [editor, orphans, hostFor]);

  const settle = (key: string, keep: boolean) => {
    undoBoundary(editor);
    try {
      if (keep) clearPending(editor, key);
      else removePending(editor, key);
    } finally {
      undoBoundary(editor);
    }
    scan();
  };

  return (
    <>
      {orphans.map((orphan) =>
        createPortal(
          <div className="ai-orphan ai-rise" onMouseDown={(event) => event.stopPropagation()}>
            <AiMark size={14} tone="current" className="opacity-70" />
            <span className="min-w-0 flex-1 truncate">AI text that wasn’t kept or discarded</span>
            <button
              type="button"
              className="ai-suggest-button ai-suggest-button--accept"
              onClick={() => settle(orphan.key, true)}
            >
              <Check size={14} />
              Keep
            </button>
            <button
              type="button"
              className="ai-suggest-button"
              onClick={() => settle(orphan.key, false)}
            >
              <X size={14} />
              Remove
            </button>
          </div>,
          hostFor(orphan.key),
          orphan.key,
        ),
      )}
    </>
  );
}
