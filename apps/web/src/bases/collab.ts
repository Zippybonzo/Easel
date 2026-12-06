"use client";

import type { GridCursor } from "@/collab/cursor";
import { type Room, useRoom } from "@/collab/room";

export type { Room, RoomDelta, RoomPeer } from "@/collab/room";

/** What a person in a base shares: pointer, the table and view they are on, their selection. */
export type BaseCursor = GridCursor & {
  tableId?: string;
  viewId?: string;
  cell?: { rowId: string; fieldId: string };
};

/** One room per base, joined while the base screen is open. Disconnected rooms are inert. */
export function useBaseRoom(baseId: string | null): Room<BaseCursor> {
  return useRoom<BaseCursor>(baseId ? `base:${baseId}` : null);
}
