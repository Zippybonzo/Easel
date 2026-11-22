"use client";

import type { Room } from "@/collab/room";
import { arriveRows, dropGhosts, expire, isBusy } from "@/database/ai-activity";
import { useToast } from "@/ui/toast";
import { useEffect, useRef } from "react";
import { basePost } from "./api";

/** What src/server/ai/describe-records-job.ts puts on a base room update's `meta`. */
type AiMeta = {
  ai: "describe";
  requestId: string | null;
  userId: string | null;
  done?: boolean;
  created?: number;
  error?: string | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Described records arrive as one live update once the queue has made them. Everyone watching
 * sees them drop into the grid one after another; whoever asked also gets the toast (with Undo).
 * The grid itself reads the new records in through its usual remote handling.
 */
export function useBaseAiLive(input: {
  room: Room<any>;
  baseId: string;
  me: string;
  reload: () => Promise<void>;
}) {
  const { toast } = useToast();
  const live = useRef(input);
  live.current = input;

  useEffect(
    () =>
      input.room.onData((delta) => {
        const meta = delta.meta as AiMeta | undefined;
        if (meta?.ai !== "describe" || !delta.scope) return;
        const key = `base:${delta.scope}`;
        const ids = (delta.records ?? []).map((r) => String(r.id));
        // The grid reads them in first; the drop-in plays once they have a row to land on.
        setTimeout(() => arriveRows(key, ids), 120);
        if (meta.requestId) dropGhosts(key, meta.requestId);
        if (meta.userId !== live.current.me || !meta.done) return;
        if (!meta.created) {
          toast(meta.error ?? "No records were added.", { tone: "error" });
          return;
        }
        toast(`Added ${plural(meta.created, "record", "records")}`, {
          action: {
            label: "Undo",
            onClick: () =>
              void basePost(
                `/api/bases/${live.current.baseId}/tables/${delta.scope}/records/bulk`,
                { action: "delete", selection: { ids: ids.map(Number) } },
              )
                .then(() => live.current.reload())
                .catch(() => toast("Those records couldn’t be removed", { tone: "error" })),
          },
        });
      }),
    [input.room, toast],
  );
}

/** Stops the "Writing…" state that has waited too long, and reads the table again. */
export function useBaseAiExpiry(tableId: string, reload: () => Promise<void>) {
  const again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    const key = `base:${tableId}`;
    const timer = setInterval(() => {
      if (isBusy(key) && expire(key)) void again.current().catch(() => {});
    }, 10_000);
    return () => clearInterval(timer);
  }, [tableId]);
}
