"use client";

import { useWorkspace } from "@/ui/app/providers";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type RoomClient, acquireRoom, releaseRoom } from "./room-client";

/**
 * Shared-room presence. A room is a set of people looking at the same database (`db:<id>`)
 * or base (`base:<id>`): who is here, where their pointer and selection are, and a few
 * ephemeral events ("rows-changed"). It runs on Yjs awareness, the same mechanism as page
 * cursors, over the Durable Object machinery the page editor already uses. Nothing is
 * stored; see docs/architecture.md ("Shared rooms") for the traffic it generates.
 */

export type RoomUser = { id: string; name: string; color: string; avatarUrl: string | null };

export type RoomPeer<C = unknown> = {
  clientId: number;
  user: RoomUser;
  cursor: C | null;
  lastActive: number;
};

/**
 * A committed change pushed by the server (never by another client). Peers apply it in
 * place; they refetch only on `resync` or when a gap in `seq` shows they missed something.
 * `scope` is the databaseId for `db:` rooms and the tableId for `base:` rooms.
 */
export type RoomDelta = {
  seq: number;
  actor: { userId: string; clientId?: number } | null;
  scope: string;
  kind: "upsert" | "delete" | "reorder" | "schema" | "views" | "resync";
  records?: { id: string; values?: Record<string, unknown>; [k: string]: unknown }[];
  ids?: string[];
  meta?: unknown;
};

export type Room<C = unknown> = {
  /** Everyone else in the room (other tabs of the same person included), stable order. */
  peers: RoomPeer<C>[];
  connected: boolean;
  /** Coalesced to at most one message per 100ms; nothing is sent while alone. */
  setCursor(cursor: C | null): void;
  /** Small ephemeral events, e.g. "rows-changed". Delivered to the other peers only. */
  broadcast(event: string, payload?: unknown): void;
  on(event: string, handler: (payload: unknown, from: RoomPeer<C> | null) => void): () => void;
  /**
   * Server-published deltas. The local client's own writes are filtered out (echoes), and a
   * `resync` delta (`seq: -1`) is synthesised after a reconnect or a gap in `seq`.
   */
  onData(handler: (delta: RoomDelta) => void): () => void;
};

const NO_PEERS: never[] = [];
const INERT: Room<any> = {
  peers: NO_PEERS,
  connected: false,
  setCursor: () => {},
  broadcast: () => {},
  on: () => () => {},
  onData: () => () => {},
};
const EMPTY_SNAPSHOT = { peers: NO_PEERS, connected: false };
const noopSubscribe = () => () => {};

/** `roomId` is `db:<databaseId>` or `base:<baseId>`; `null` means not joined. */
export function useRoom<C = unknown>(roomId: string | null): Room<C> {
  const { user } = useWorkspace();
  const [client, setClient] = useState<RoomClient | null>(null);
  const identity = useMemo<RoomUser>(
    () => ({ id: user.id, name: user.name, color: user.color, avatarUrl: user.avatarUrl }),
    [user.id, user.name, user.color, user.avatarUrl],
  );

  useEffect(() => {
    if (!roomId) {
      setClient(null);
      return;
    }
    const acquired = acquireRoom(roomId, identity);
    setClient(acquired);
    return () => {
      releaseRoom(roomId);
      setClient(null);
    };
  }, [roomId]);

  useEffect(() => {
    client?.setUser(identity);
  }, [client, identity]);

  const snapshot = useSyncExternalStore(
    client ? client.subscribe : noopSubscribe,
    client ? client.getSnapshot : () => EMPTY_SNAPSHOT,
    () => EMPTY_SNAPSHOT,
  );

  return useMemo<Room<C>>(
    () =>
      client
        ? ({
            peers: snapshot.peers,
            connected: snapshot.connected,
            setCursor: client.setCursor,
            broadcast: client.broadcast,
            on: client.on,
            onData: client.onData,
          } as Room<C>)
        : (INERT as Room<C>),
    [client, snapshot],
  );
}
