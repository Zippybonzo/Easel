"use client";

import type { Room } from "@/collab/room";
import { useToast } from "@/ui/toast";
import { useEffect, useRef } from "react";
import {
  arriveRows,
  dropGhosts,
  expire,
  isBusy,
  revealCells,
  settleCells,
  settleProperties,
} from "../ai-activity";
import { deleteRows } from "./row-operations";

/** What src/server/ai/live-rows.ts puts on a live update's `meta`. */
type AiRowsMeta = {
  ai: "autofill" | "describe";
  requestId: string | null;
  userId: string | null;
  propertyIds?: string[];
  settled?: string[];
  done?: boolean;
  filled?: number;
  failed?: number;
  created?: number;
  error?: string | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Turns the room's AI updates into motion (../ai-activity): filled cells cascade in, described
 * rows drop in one after another, and the person who asked hears how it went. Whoever is
 * watching sees the same cascade; only the asker gets the toast.
 */
export function useAiLive(input: {
  room: Room<any>;
  me: string;
  /** Where a row is on screen, so a batch cascades top to bottom. */
  order: (rowId: string) => number;
  reloadRows: () => Promise<void>;
}) {
  const { toast } = useToast();
  const live = useRef(input);
  live.current = input;

  useEffect(
    () =>
      input.room.onData((delta) => {
        const meta = delta.meta as AiRowsMeta | undefined;
        if (!meta?.ai) return;
        const db = delta.scope;
        const records = delta.records ?? [];
        const mine = meta.userId === live.current.me;
        if (meta.ai === "autofill") {
          const props = meta.propertyIds ?? [];
          revealCells(
            db,
            records.flatMap((r) =>
              Object.keys(r.values ?? {})
                .filter((p) => props.includes(p))
                .map((propertyId) => ({ rowId: r.id, propertyId })),
            ),
            live.current.order,
          );
          settleCells(db, meta.settled ?? [], props);
          if (meta.done) {
            settleProperties(db, props);
            if (mine && meta.failed)
              toast(
                meta.filled
                  ? `Filled ${plural(meta.filled, "row", "rows")}. ${plural(meta.failed, "row", "rows")} couldn’t be filled${meta.error ? `: ${meta.error.replace(/[.!?]*$/, "")}` : ""}.`
                  : `Couldn’t fill these rows${meta.error ? `: ${meta.error.replace(/[.!?]*$/, "")}` : ""}.`,
                { tone: "error" },
              );
          }
          return;
        }
        const ids = records.map((r) => r.id);
        arriveRows(db, ids);
        if (meta.done && meta.requestId) dropGhosts(db, meta.requestId);
        if (!mine || !meta.done) return;
        if (!meta.created) {
          toast(meta.error ?? "No rows were added.", { tone: "error" });
          return;
        }
        toast(`Added ${plural(meta.created, "row", "rows")}`, {
          action: {
            label: "Undo",
            onClick: () =>
              void deleteRows(db, ids)
                .then(() => live.current.reloadRows())
                .catch(() => toast("Those rows couldn’t be removed", { tone: "error" })),
          },
        });
      }),
    [input.room, toast],
  );
}

/** Stops shimmer that has waited too long, and reads the rows again. */
export function useAiExpiry(databaseId: string | undefined, reloadRows: () => Promise<void>) {
  const reload = useRef(reloadRows);
  reload.current = reloadRows;
  useEffect(() => {
    if (!databaseId) return;
    const timer = setInterval(() => {
      if (isBusy(databaseId) && expire(databaseId)) void reload.current().catch(() => {});
    }, 10_000);
    return () => clearInterval(timer);
  }, [databaseId]);
}
