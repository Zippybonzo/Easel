import {
  AWARENESS_PEER_TIMEOUT_MS,
  AWARENESS_RENEW_MS,
  HIDDEN_PARK_MS,
  IDLE_PARK_MS,
  reconnectDelay,
} from "@/editor/collab/provider";
import { setRoomWriteHints } from "@/lib/fetcher";
import {
  markWsBlocked,
  onWsHealth,
  probeWebSocket,
  reprobeIfDue,
  wsBlocked,
} from "@/lib/ws-health";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as Y from "yjs";
import type { RoomDelta, RoomPeer, RoomUser } from "./room";

/**
 * The transport behind `useRoom`. No React in here, so it can be tested with a fake socket.
 *
 * Every rule of the Durable Object cost table applies (docs/architecture.md): nothing is
 * sent while alone, local changes are coalesced to one message per 100ms, a hidden or idle
 * tab withdraws its state, renewals are slow and only happen with a peer present, and
 * keepalives are the auto-answered "ping". The server (PageDocument in room mode) relays
 * awareness and events without loading a document and keeps no timers.
 */

const MESSAGE_AWARENESS = 1;
const MESSAGE_CUSTOM = 5;
/** Server-authored data delta: `{ e: epoch, s: seq, d: delta }`. */
const MESSAGE_DATA = 6;
const COALESCE_MS = 100;
const CHECK_MS = 5_000;
const PING_MS = 30_000;
/** Closed by the server for a reason that retrying cannot fix. */
const CLOSE_FINAL = new Set([1008, 4403]);
/** A room that never once opened is almost certainly not ours to join (404 at upgrade). */
const MAX_COLD_RETRIES = 5;
const MAX_EVENT_BYTES = 8 * 1024;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"];
/**
 * Over HTTP (sockets blocked on this network) the room is polled from the Worker, never the
 * room's object: who else is here and a revision that published writes bump. These are how
 * often, while the tab is in use and while it is idle; a hidden tab does not poll at all.
 */
export const HTTP_ROOM_POLL_MS = 15_000;
export const HTTP_ROOM_IDLE_POLL_MS = 60_000;
const HTTP_ROOM_HEARTBEAT_MS = 50_000;

type LocalState = { user: RoomUser; cursor: unknown; lastActive: number };
type Handler = (payload: unknown, from: RoomPeer<any> | null) => void;
export type RoomSnapshot = { peers: RoomPeer<any>[]; connected: boolean };

export type RoomClientOptions = {
  createSocket?: (url: string) => WebSocket;
  url?: string;
  now?: () => number;
  fetch?: typeof fetch;
  /** Whether sockets are known not to get through (defaults to src/lib/ws-health.ts). */
  socketsBlocked?: () => boolean;
};

export function roomSocketUrl(roomId: string): string {
  const secure = typeof location !== "undefined" && location.protocol === "https:";
  const host = typeof location !== "undefined" ? location.host : "";
  return `${secure ? "wss:" : "ws:"}//${host}/ws/room/${encodeURIComponent(roomId)}`;
}

export class RoomClient {
  readonly awareness: awarenessProtocol.Awareness;
  private readonly doc = new Y.Doc();
  private socket: WebSocket | null = null;
  private opened = false;
  private everOpened = false;
  private retries = 0;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private pending = new Set<number>();
  private present = new Set<number>();
  private seenAt = new Map<number, number>();
  private localUpdatedAt = 0;
  private parked: LocalState | null = null;
  private hiddenSince: number | null = null;
  private lastActivity: number;
  private handlers = new Map<string, Set<Handler>>();
  private dataHandlers = new Set<(delta: RoomDelta) => void>();
  private epoch: string | null = null;
  private lastSeq = 0;
  private listeners = new Set<() => void>();
  private snapshot: RoomSnapshot = { peers: [], connected: false };
  private user: RoomUser;
  private url: string;
  private createSocket: (url: string) => WebSocket;
  private now: () => number;
  private fetchImpl: typeof fetch;
  /** Polling over HTTP instead of a socket (see HTTP_ROOM_POLL_MS). */
  private http = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private roomRev: number | null = null;
  private lastHeartbeat = 0;
  private detecting = false;
  private offHealth: (() => void) | null = null;

  constructor(
    readonly roomId: string,
    user: RoomUser,
    options: RoomClientOptions = {},
  ) {
    this.user = user;
    this.now = options.now ?? Date.now;
    this.lastActivity = this.now();
    this.url = options.url ?? roomSocketUrl(roomId);
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url));
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    clearInterval(this.awareness._checkInterval);
    this.awareness.on("change", this.onChange);
    this.awareness.on("update", this.onUpdate);
    this.awareness.setLocalState({
      user,
      cursor: null,
      lastActive: this.now(),
    } satisfies LocalState);

    if (typeof window !== "undefined") {
      for (const type of ACTIVITY_EVENTS)
        window.addEventListener(type, this.onActivity, { passive: true });
      window.addEventListener("beforeunload", this.onUnload);
      window.addEventListener("online", this.onOnline);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", this.onVisibility);
        if (document.visibilityState === "hidden") this.hiddenSince = this.now();
      }
    }
    this.checkTimer = setInterval(() => this.check(), CHECK_MS);
    this.offHealth = onWsHealth((blocked) => {
      if (blocked) this.useHttp();
      else this.useSockets();
    });
    if ((options.socketsBlocked ?? (() => wsBlocked()))()) this.useHttp();
    else this.connect();
  }

  // ----- HTTP fallback ----------------------------------------------------------------

  /** Sockets don't get through: stop trying them and poll the room's revision instead. */
  private useHttp(): void {
    if (this.closed || this.http) return;
    this.http = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopPing();
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {}
    this.publish(false);
    this.schedulePoll(0);
  }

  private useSockets(): void {
    if (this.closed || !this.http) return;
    this.http = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.leaveHttp();
    this.retries = 0;
    this.connect();
    // What changed while polling may have been missed between the last poll and now.
    this.emitData({ seq: -1, actor: null, scope: "", kind: "resync" });
  }

  private schedulePoll(delay: number): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.closed || !this.http || this.isHidden()) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll();
    }, delay);
  }

  private pollUrl(): string {
    return `/collab/room/${encodeURIComponent(this.roomId)}`;
  }

  /** Exposed for tests. */
  async poll(): Promise<void> {
    if (this.closed || !this.http) return;
    const now = this.now();
    const heartbeat = now - this.lastHeartbeat >= HTTP_ROOM_HEARTBEAT_MS;
    let next = now - this.lastActivity >= IDLE_PARK_MS ? HTTP_ROOM_IDLE_POLL_MS : HTTP_ROOM_POLL_MS;
    try {
      const res = await this.fetchImpl(this.pollUrl(), {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ c: this.doc.clientID, h: heartbeat ? 1 : 0 }),
      });
      if (res.status === 404 || res.status === 401) return; // not ours to watch any more
      if (res.ok) {
        const body = (await res.json()) as { rev?: number };
        if (heartbeat) this.lastHeartbeat = now;
        const rev = typeof body.rev === "number" ? body.rev : 0;
        if (this.roomRev !== null && rev !== this.roomRev)
          this.emitData({ seq: -1, actor: null, scope: "", kind: "resync" });
        this.roomRev = rev;
      } else next = HTTP_ROOM_IDLE_POLL_MS;
    } catch {
      next = HTTP_ROOM_IDLE_POLL_MS;
    }
    // Networks change; this only probes if no tab has in the last ten minutes.
    void reprobeIfDue().catch(() => {});
    this.schedulePoll(next);
  }

  private leaveHttp(): void {
    if (!this.lastHeartbeat) return;
    this.lastHeartbeat = 0;
    try {
      void this.fetchImpl(this.pollUrl(), {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ c: this.doc.clientID, l: 1 }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }

  /** Two sockets failed before one ever opened: are sockets blocked here, or is it us? */
  private async detectBlocked(): Promise<void> {
    if (this.detecting || this.closed || this.http) return;
    this.detecting = true;
    try {
      if (!(await probeWebSocket())) {
        markWsBlocked();
        this.useHttp();
      }
    } finally {
      this.detecting = false;
    }
  }

  // ----- external store ---------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RoomSnapshot => this.snapshot;

  private publish(connected = this.snapshot.connected): void {
    const peers = this.computePeers();
    const same =
      connected === this.snapshot.connected &&
      peers.length === this.snapshot.peers.length &&
      peers.every((p, i) => samePeer(p, this.snapshot.peers[i]!));
    if (same) return;
    this.snapshot = { peers, connected };
    for (const listener of this.listeners) listener();
  }

  private computePeers(): RoomPeer<any>[] {
    const peers: RoomPeer<any>[] = [];
    for (const [clientId, state] of this.awareness.getStates()) {
      if (clientId === this.doc.clientID) continue;
      const s = state as Partial<LocalState> | null;
      if (!s?.user || typeof s.user.id !== "string") continue;
      peers.push({
        clientId,
        user: s.user,
        cursor: s.cursor ?? null,
        lastActive: typeof s.lastActive === "number" ? s.lastActive : 0,
      });
    }
    return peers.sort((a, b) => a.clientId - b.clientId);
  }

  // ----- public room API --------------------------------------------------------------

  setCursor = (cursor: unknown): void => {
    const local = this.parked ?? (this.awareness.getLocalState() as LocalState | null);
    if (!local) return;
    if (cursorEqual(local.cursor, cursor)) return;
    const next: LocalState = { ...local, cursor, lastActive: this.now() };
    if (this.parked) this.parked = next;
    else this.awareness.setLocalState(next);
  };

  broadcast = (event: string, payload?: unknown): void => {
    // Alone, nobody can hear it and sending would only wake the room's object.
    if (!this.hasPeers() || this.socket?.readyState !== 1) return;
    let json: string;
    try {
      json = JSON.stringify({ c: this.doc.clientID, p: payload ?? null });
    } catch {
      return;
    }
    if (json.length > MAX_EVENT_BYTES) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_CUSTOM);
    encoding.writeVarString(encoder, event);
    encoding.writeVarString(encoder, json);
    this.socket.send(encoding.toUint8Array(encoder));
  };

  on = (event: string, handler: Handler): (() => void) => {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  };

  onData = (handler: (delta: RoomDelta) => void): (() => void) => {
    this.dataHandlers.add(handler);
    return () => {
      this.dataHandlers.delete(handler);
    };
  };

  get clientId(): number {
    return this.doc.clientID;
  }

  hasPeersNow(): boolean {
    return this.hasPeers();
  }

  /** Feed one data message (exposed for tests). Applies the echo, epoch and gap rules. */
  receiveData(epoch: string, seq: number, delta: RoomDelta): void {
    let gap = false;
    if (this.epoch === epoch) gap = seq !== this.lastSeq + 1;
    // A new epoch is the object waking from hibernation: its counter restarts, and nothing
    // is lost across a hibernation, so only a seq jump inside one epoch is a gap.
    this.epoch = epoch;
    this.lastSeq = seq;
    if (gap) {
      this.emitData({ seq: -1, actor: null, scope: delta.scope, kind: "resync" });
      return;
    }
    if (delta.actor?.clientId === this.doc.clientID) return;
    this.emitData({ ...delta, seq });
  }

  private emitData(delta: RoomDelta): void {
    for (const handler of [...this.dataHandlers]) {
      try {
        handler(delta);
      } catch (e) {
        console.error("room data handler failed", e);
      }
    }
  }

  setUser(user: RoomUser): void {
    if (
      user.id === this.user.id &&
      user.name === this.user.name &&
      user.color === this.user.color &&
      user.avatarUrl === this.user.avatarUrl
    )
      return;
    this.user = user;
    if (this.parked) this.parked = { ...this.parked, user };
    else {
      const local = this.awareness.getLocalState() as LocalState | null;
      if (local) this.awareness.setLocalState({ ...local, user });
    }
  }

  // ----- awareness traffic ------------------------------------------------------------

  private hasPeers(): boolean {
    for (const id of this.awareness.getStates().keys()) if (id !== this.doc.clientID) return true;
    return false;
  }

  private onChange = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    for (const id of removed) this.present.delete(id);
    this.publish();
    if (origin !== "remote") return;
    // Someone arrived (or came back from hidden): they may not have our state, because we
    // sent nothing while alone and the object forgets awareness when it hibernates.
    let arrived = false;
    for (const id of [...added, ...updated]) {
      if (id === this.doc.clientID || this.present.has(id)) continue;
      this.present.add(id);
      arrived = true;
    }
    if (arrived) {
      this.pending.add(this.doc.clientID);
      this.schedule();
    }
  };

  private onUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    const now = this.now();
    for (const id of removed) this.seenAt.delete(id);
    if (origin === "remote") {
      for (const id of [...added, ...updated]) this.seenAt.set(id, now);
      return;
    }
    if (origin === "timeout" || origin === "disconnect") return;
    this.localUpdatedAt = now;
    if (!this.hasPeers()) return;
    for (const id of [...added, ...updated, ...removed]) this.pending.add(id);
    if (removed.length) {
      this.flush();
      return;
    }
    this.schedule();
  };

  private schedule(): void {
    this.flushTimer ??= setTimeout(() => this.flush(), COALESCE_MS);
  }

  private flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.pending.size) return;
    const changed = [...this.pending];
    this.pending.clear();
    this.sendAwareness(changed);
  }

  private sendAwareness(ids: number[]): void {
    if (this.socket?.readyState !== 1) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, ids),
    );
    this.socket.send(encoding.toUint8Array(encoder));
  }

  // ----- parking and liveness ---------------------------------------------------------

  private isHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private onActivity = () => {
    const wasIdle = this.now() - this.lastActivity >= IDLE_PARK_MS;
    this.lastActivity = this.now();
    if (this.parked && !this.isHidden()) this.unpark();
    if (wasIdle && this.http) this.schedulePoll(0);
  };

  private onVisibility = () => {
    if (this.isHidden()) {
      this.hiddenSince ??= this.now();
      return;
    }
    this.hiddenSince = null;
    this.onActivity();
    if (this.http) this.schedulePoll(0);
  };

  private park(): void {
    const state = this.awareness.getLocalState() as LocalState | null;
    if (this.parked || !state) return;
    this.parked = state;
    this.awareness.setLocalState(null);
  }

  private unpark(): void {
    const state = this.parked;
    if (!state) return;
    this.parked = null;
    this.awareness.setLocalState(state);
  }

  /** Slower than y-protocols' own check: see the cost table. */
  check(): void {
    const now = this.now();
    const hiddenFor = this.hiddenSince === null ? 0 : now - this.hiddenSince;
    if (hiddenFor >= HIDDEN_PARK_MS || now - this.lastActivity >= IDLE_PARK_MS) this.park();
    const local = this.awareness.getLocalState();
    if (local && now - this.localUpdatedAt >= AWARENESS_RENEW_MS && this.hasPeers())
      this.awareness.setLocalState(local);
    const stale: number[] = [];
    for (const [id, at] of this.seenAt)
      if (
        id !== this.doc.clientID &&
        this.awareness.states.has(id) &&
        now - at >= AWARENESS_PEER_TIMEOUT_MS
      )
        stale.push(id);
    if (stale.length) awarenessProtocol.removeAwarenessStates(this.awareness, stale, "timeout");
  }

  private onUnload = () => {
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "unload");
  };

  private onOnline = () => {
    if (this.closed) return;
    if (this.http) {
      this.schedulePoll(0);
      return;
    }
    const state = this.socket?.readyState;
    if (state === 0 || state === 1) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retries = 0;
    this.connect();
  };

  // ----- socket -----------------------------------------------------------------------

  private connect(): void {
    if (this.closed || this.http) return;
    let socket: WebSocket;
    try {
      socket = this.createSocket(this.url);
    } catch {
      return;
    }
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    this.opened = false;

    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.opened = true;
      const reconnected = this.everOpened;
      this.everOpened = true;
      this.epoch = null;
      this.lastSeq = 0;
      // Anything published while the socket was down is lost: refetch once.
      if (reconnected) this.emitData({ seq: -1, actor: null, scope: "", kind: "resync" });
      this.retries = 0;
      this.pingTimer = setInterval(() => {
        if (socket === this.socket && socket.readyState === 1) socket.send("ping");
      }, PING_MS);
      this.publish(true);
      // One message on connect, even alone: it is what lets the first peer see us.
      if (this.awareness.getLocalState()) this.sendAwareness([this.doc.clientID]);
    };

    socket.onmessage = (event) => {
      if (socket !== this.socket || typeof event.data === "string") return;
      try {
        const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
        const type = decoding.readVarUint(decoder);
        if (type === MESSAGE_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(
            this.awareness,
            decoding.readVarUint8Array(decoder),
            "remote",
          );
        } else if (type === MESSAGE_DATA) {
          const parsed = JSON.parse(decoding.readVarString(decoder)) as {
            e: string;
            s: number;
            d: RoomDelta;
          };
          this.receiveData(parsed.e, parsed.s, parsed.d);
        } else if (type === MESSAGE_CUSTOM) {
          const name = decoding.readVarString(decoder);
          let envelope: { c?: number; p?: unknown } = {};
          try {
            envelope = JSON.parse(decoding.readVarString(decoder));
          } catch {}
          this.dispatch(name, envelope.p ?? null, envelope.c);
        }
      } catch {}
    };

    socket.onclose = (event) => {
      if (socket !== this.socket || this.closed) return;
      this.stopPing();
      this.socket = null;
      // Whoever was here may be gone; they re-announce if they are still around.
      const others = [...this.awareness.getStates().keys()].filter(
        (id) => id !== this.doc.clientID,
      );
      if (others.length)
        awarenessProtocol.removeAwarenessStates(this.awareness, others, "disconnect");
      this.pending.clear();
      this.publish(false);
      if (CLOSE_FINAL.has(event.code)) return;
      if (!this.everOpened && this.retries >= MAX_COLD_RETRIES) return;
      this.retries++;
      if (!this.everOpened && this.retries === 2) void this.detectBlocked();
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.connect();
      }, reconnectDelay(this.retries));
    };

    socket.onerror = () => socket.close();
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private dispatch(event: string, payload: unknown, clientId: number | undefined): void {
    const set = this.handlers.get(event);
    if (!set?.size) return;
    const from =
      typeof clientId === "number"
        ? (this.snapshot.peers.find((p) => p.clientId === clientId) ?? null)
        : null;
    for (const handler of [...set]) {
      try {
        handler(payload, from);
      } catch (e) {
        console.error("room handler failed", event, e);
      }
    }
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.checkTimer) clearInterval(this.checkTimer);
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.stopPing();
    this.offHealth?.();
    if (this.http) this.leaveHttp();
    this.awareness.off("change", this.onChange);
    this.awareness.off("update", this.onUpdate);
    if (typeof window !== "undefined") {
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, this.onActivity);
      window.removeEventListener("beforeunload", this.onUnload);
      window.removeEventListener("online", this.onOnline);
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", this.onVisibility);
    }
    // The socket's close tells the object to drop our state; no message of ours is needed.
    this.socket?.close();
    this.socket = null;
    this.awareness.destroy();
    this.doc.destroy();
    this.listeners.clear();
    this.dataHandlers.clear();
    this.handlers.clear();
  }
}

function samePeer(a: RoomPeer<any>, b: RoomPeer<any>): boolean {
  return (
    a.clientId === b.clientId &&
    a.lastActive === b.lastActive &&
    a.user.id === b.user.id &&
    a.user.name === b.user.name &&
    a.user.color === b.user.color &&
    a.user.avatarUrl === b.user.avatarUrl &&
    cursorEqual(a.cursor, b.cursor)
  );
}

export function cursorEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

// ----- shared clients ---------------------------------------------------------------------

const SHARE_GRACE_MS = 2_000;
type Entry = { client: RoomClient; refs: number; timer: ReturnType<typeof setTimeout> | null };
const registry = new Map<string, Entry>();

/** Components that use the same room share one socket; it closes shortly after the last leaves. */
export function acquireRoom(roomId: string, user: RoomUser): RoomClient {
  let entry = registry.get(roomId);
  if (!entry) {
    entry = { client: new RoomClient(roomId, user), refs: 0, timer: null };
    registry.set(roomId, entry);
  }
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.refs++;
  publishHints();
  return entry.client;
}

export function releaseRoom(roomId: string): void {
  const entry = registry.get(roomId);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs > 0 || entry.timer) return;
  entry.timer = setTimeout(() => {
    if (entry.refs > 0) return;
    entry.client.destroy();
    registry.delete(roomId);
    publishHints();
  }, SHARE_GRACE_MS);
}

/**
 * Writes carry `x-easel-room: <roomId>:<clientId>` per joined room, so the server can
 * attribute the write and this client can drop the echo of its own change.
 */
function publishHints(): void {
  setRoomWriteHints(
    registry.size
      ? () => [...registry.entries()].map(([id, e]) => `${id}:${e.client.clientId}`).join(",")
      : null,
  );
}
