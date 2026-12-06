"use client";

import { aiParticipants } from "@/editor/ai/cursors";
import { useEffect, useState } from "react";
import type { Awareness } from "y-protocols/awareness";

/**
 * The AI participants at work on a page right now (a person's writing tools, or a server-side
 * agent announced by the page's Durable Object), for presence avatars. Reads awareness only.
 */
export function useAiPresence(awareness: Awareness | null | undefined) {
  const [list, setList] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const update = () => {
      const next = aiParticipants(awareness);
      setList((prev) =>
        prev.length === next.length && prev.every((p, i) => p.id === next[i]?.id) ? prev : next,
      );
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  return list;
}
