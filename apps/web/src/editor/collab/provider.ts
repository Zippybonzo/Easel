"use client";

import { workspaceHeaders } from "@/lib/fetcher";
import {
  REPROBE_MS,
  markWsBlocked,
  onWsHealth,
  probeWebSocket,
  reprobeIfDue,
  wsBlocked,
} from "@/lib/ws-health";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { HttpSync } from "./http-sync";
import { OfflineDoc } from "./offline";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_AUTH = 2;
const MESSAGE_CUSTOM = 5;

const CLOSE_WORKSPACE_UNAVAILABLE = 1008;
const CLOSE_SYNC_TIMEOUT = 4000;
const CLOSE_ACCESS_ENDED = 4403;

const AWARENESS_DELAY_MS = 100;
/**
 * Every awareness message wakes the page's Durable Object, which then stays billed for
 * ~10s. y-protocols re-sends an unchanged state every 15s and drops silent peers after
 * 30s, which with two tabs open keeps the object resident around the clock. We run our
 * own, slower clock instead (all clients run this code, so they agree on it).
 */
export const AWARENESS_RENEW_MS = 60_000;
export const AWARENESS_PEER_TIMEOUT_MS = 150_000;
const AWARENESS_CHECK_MS = 5_000;
/** A tab hidden this long withdraws its cursor, so it stops renewing it. */
export const HIDDEN_PARK_MS = 15_000;
/** A visible tab with no pointer or key input for this long does the same. */
export const IDLE_PARK_MS = 5 * 60_000;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"];
const PING_INTERVAL_MS = 30_000;
const SYNC_TIMEOUT_MS = 15_000;
const HEALTHY_AFTER_MS = 10_000;
const MAX_RETRY_DELAY_MS = 30_000;
/**
 * Sockets that fail this many times in a row without ever working make the provider ask
 * whether WebSockets get through at all (see src/lib/ws-health.ts). If they don't, it
 * switches to the HTTP transport (./http-sync.ts) instead of retrying forever.
 */
const FAILURES_BEFORE_PROBE = 2;

const ACCESS_ENDED = "Your access to this page has ended";
const WORKSPACE_UNAVAILABLE = "This workspace is unavailable";
const SESSION_EXPIRED = "Your session has expired. Sign in again to keep editing";

export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "readonly";
export type Transport = "ws" | "http";

export type CustomEventHandler = (event: string, payload: unknown) => void;

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_RETRY_DELAY_MS, 500 * 2 ** Math.min(Math.max(attempt, 1), 6));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

export class EaselProvider {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  private socket: WebSocket | null = null;
  private url: string;
  private retries = 0;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private healthyTimer: ReturnType<typeof setTimeout> | null = null;
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pendingAwareness = new Set<number>();
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  /** Local awareness state set aside while the tab is hidden or idle. */
  private parked: Record<string, unknown> | null = null;
  private hiddenSince: number | null = null;
  private lastActivity = Date.now();
  /** Remote clients we currently hold a state for, to spot one (re)appearing. */
  private present = new Set<number>();
  /** When each remote state was last heard from, and when ours last changed or renewed. */
  private seenAt = new Map<number, number>();
  private localUpdatedAt = 0;
  private statusListeners = new Set<(status: ConnectionStatus, reason?: string) => void>();
  private customListeners = new Set<CustomEventHandler>();
  private syncedListeners = new Set<() => void>();
  private offline: OfflineDoc | null = null;
  private pageId: string;
  private opened = false;
  private probing = false;
  private authSeen = false;
  /** Sockets that closed without ever syncing, since the last one that did. */
  private socketFailures = 0;
  private detecting = false;
  private http: HttpSync | null = null;
  private reprobeTimer: ReturnType<typeof setInterval> | null = null;
  private offHealth: (() => void) | null = null;
  transport: Transport = "ws";
  status: ConnectionStatus = "connecting";
  reason: string | undefined;
  synced = false;

  constructor(pageId: string, doc?: Y.Doc, userId?: string) {
    this.pageId = pageId;
    this.doc = doc ?? new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    clearInterval(this.awareness._checkInterval);
    const protocol =
      typeof location !== "undefined" && location.protocol === "https:" ? "wss:" : "ws:";
    const host = typeof location !== "undefined" ? location.host : "";
    this.url = `${protocol}//${host}/ws/${pageId}`;

    this.doc.on("update", this.onDocUpdate);
    this.awareness.on("change", this.onAwarenessChange);
    this.awareness.on("update", this.onAwarenessUpdate);
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", this.onUnload);
      window.addEventListener("online", this.onOnline);
      for (const type of ACTIVITY_EVENTS)
        window.addEventListener(type, this.onActivity, { passive: true });
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", this.onVisibility);
        if (this.isHidden()) this.hiddenSince = Date.now();
      }
      this.checkTimer = setInterval(() => this.checkAwareness(), AWARENESS_CHECK_MS);
      window.addEventListener("pagehide", this.onPageHide);
      this.offHealth = onWsHealth((blocked) => {
        if (!blocked && this.transport === "http") this.useSockets();
      });
      if (userId) {
        this.offline = new OfflineDoc(pageId, this.doc, userId);
        void this.offline.ready.then(() => this.start());
      } else this.start();
    }
  }

  /** Sockets, unless this browser is known to have them blocked. */
  private start() {
    if (this.closed) return;
    if (wsBlocked()) this.useHttp();
    else this.connect();
  }

  /**
   * Sockets keep failing before they ever sync. Ask the Worker's own probe socket (no
   * Durable Object involved) and check the page is reachable over HTTP: if the probe fails
   * and HTTP works, WebSockets are being blocked on this network, so use HTTP.
   */
  private async detectBlocked() {
    if (this.detecting || this.closed || this.transport !== "ws") return;
    this.detecting = true;
    try {
      const [socketsWork, access] = await Promise.all([probeWebSocket(), this.probeAccess()]);
      if (this.closed || this.transport !== "ws") return;
      if (!socketsWork && access === "ok") {
        markWsBlocked();
        this.useHttp();
      }
    } finally {
      this.detecting = false;
    }
  }

  private useHttp() {
    if (this.closed || this.transport === "http") return;
    this.transport = "http";
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {}
    this.setStatus("connecting");
    this.http = new HttpSync(
      {
        doc: this.doc,
        awareness: this.awareness,
        origin: this,
        isHidden: () => this.isHidden(),
        isIdle: () => Date.now() - this.lastActivity >= IDLE_PARK_MS,
        onSynced: () => this.markSynced(),
        onConnected: () => this.setStatus("connected"),
        onDisconnected: () => this.setStatus("disconnected"),
        onReadOnly: (reason) => {
          this.authSeen = true;
          this.offline?.setReadOnly(true);
          this.setStatus("readonly", reason);
        },
        onRevoked: () => this.revoke(),
        onHalt: (reason) => this.halt(reason),
        onCustom: (event, payload) => {
          for (const listener of this.customListeners) listener(event, payload);
        },
      },
      this.pageId,
      { headers: () => workspaceHeaders() },
    );
    // Networks change (a laptop leaves the office): every so often, see if sockets work now.
    this.reprobeTimer = setInterval(() => {
      if (this.isHidden()) return;
      void reprobeIfDue().then((ok) => {
        if (ok) this.useSockets();
      });
    }, REPROBE_MS);
  }

  /** Back to sockets: hand anything unsaved to the server first, then sync as usual. */
  private useSockets() {
    if (this.closed || this.transport !== "http") return;
    if (this.reprobeTimer) clearInterval(this.reprobeTimer);
    this.reprobeTimer = null;
    this.http?.destroy();
    this.http = null;
    this.transport = "ws";
    this.socketFailures = 0;
    this.retries = 0;
    this.connect();
  }

  private onPageHide = (event: PageTransitionEvent) => {
    // A page kept in the back/forward cache comes back with its state; only a real unload
    // tells the server this client has gone.
    if (!event.persisted) this.http?.destroy();
  };

  get hasLocal() {
    return !!this.offline?.hasLocal && !this.offline.localReadOnly;
  }

  /**
   * The copy stored in this browser, once it has loaded: whether there is an editable one, and
   * when it last matched the server.
   */
  async localCopy(): Promise<{ editable: boolean; syncedAt: number }> {
    if (!this.offline) return { editable: false, syncedAt: 0 };
    await this.offline.ready;
    return { editable: this.hasLocal, syncedAt: this.offline.syncedAt };
  }

  private clearTimers() {
    for (const timer of [this.timer, this.syncTimer, this.healthyTimer])
      if (timer) clearTimeout(timer);
    this.timer = null;
    this.syncTimer = null;
    this.healthyTimer = null;
    this.stopPing();
  }

  /** Keepalive answered by the Durable Object's auto-responder, so it never wakes it. */
  private startPing(socket: WebSocket) {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (socket === this.socket && socket.readyState === WebSocket.OPEN) socket.send("ping");
    }, PING_INTERVAL_MS);
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private halt(reason: string) {
    this.closed = true;
    this.clearTimers();
    this.stopHttp();
    this.socket?.close();
    this.setStatus("readonly", reason);
  }

  private revoke() {
    void this.offline?.wipe();
    this.halt(ACCESS_ENDED);
  }

  private async probeAccess(): Promise<"ok" | "denied" | "error"> {
    if (this.probing || typeof fetch === "undefined") return "error";
    this.probing = true;
    try {
      const res = await fetch(`/api/pages/${this.pageId}?summary=1`, {
        headers: workspaceHeaders(),
        credentials: "same-origin",
      });
      if (this.closed) return "error";
      if (res.status === 403 || res.status === 404) {
        this.revoke();
        return "denied";
      }
      if (res.status === 401) {
        this.halt(SESSION_EXPIRED);
        return "denied";
      }
      return res.ok ? "ok" : "error";
    } catch {
      return "error";
    } finally {
      this.probing = false;
    }
  }

  private stopHttp() {
    if (this.reprobeTimer) clearInterval(this.reprobeTimer);
    this.reprobeTimer = null;
    this.http?.destroy();
    this.http = null;
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    // Over HTTP the transport collects updates itself.
    if (origin === this || this.transport === "http") return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.send(encoding.toUint8Array(encoder));
  };

  private onAwarenessChange = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    for (const id of removed) this.present.delete(id);
    if (origin !== "remote") return;
    // Someone joined or came back (a peer returning from hidden/idle shows up as
    // "updated", not "added"). The Durable Object forgets awareness when it hibernates and
    // we send nothing while alone (see below), so they may not have our state: tell them,
    // even when it is null, so a stale copy held by the object is cleared.
    let arrived = false;
    for (const id of [...added, ...updated]) {
      if (id === this.doc.clientID || this.present.has(id)) continue;
      this.present.add(id);
      arrived = true;
    }
    if (arrived) {
      this.pendingAwareness.add(this.doc.clientID);
      this.awarenessTimer ??= setTimeout(() => this.flushAwareness(), AWARENESS_DELAY_MS);
    }
  };

  private hasPeers(): boolean {
    for (const id of this.awareness.getStates().keys()) if (id !== this.doc.clientID) return true;
    return false;
  }

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    const now = Date.now();
    for (const id of removed) this.seenAt.delete(id);
    if (origin === "remote") {
      for (const id of [...added, ...updated]) this.seenAt.set(id, now);
      return;
    }
    // Timeouts are a local judgement; the Durable Object drops a peer's state itself
    // when its socket closes, so there is nothing to tell anyone.
    if (origin === "timeout") return;
    this.localUpdatedAt = now;
    // With nobody else here any awareness message only wakes the page's Durable Object
    // from hibernation. Cursor moves, renewals and removals are all skipped; whoever
    // arrives next gets our current state from onAwarenessChange.
    if (!this.hasPeers()) return;
    for (const id of [...added, ...updated, ...removed]) this.pendingAwareness.add(id);
    if (removed.length) {
      this.flushAwareness();
      return;
    }
    this.awarenessTimer ??= setTimeout(() => this.flushAwareness(), AWARENESS_DELAY_MS);
  };

  private flushAwareness() {
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer);
    this.awarenessTimer = null;
    if (!this.pendingAwareness.size) return;
    if (this.transport === "http") {
      // Every object sync carries our current state; this only asks for one soon.
      this.pendingAwareness.clear();
      this.http?.awarenessChanged();
      return;
    }
    const changed = [...this.pendingAwareness];
    this.pendingAwareness.clear();
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
    );
    this.send(encoding.toUint8Array(encoder));
  }

  private isHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private onActivity = () => {
    const wasIdle = Date.now() - this.lastActivity >= IDLE_PARK_MS;
    this.lastActivity = Date.now();
    if (this.parked && !this.isHidden()) this.unpark();
    // Polling slows right down while idle; catch up as soon as someone is back.
    if (wasIdle) this.http?.wake();
  };

  private onVisibility = () => {
    if (this.isHidden()) {
      this.hiddenSince ??= Date.now();
      // Anything unsaved goes now: a hidden tab may never come back.
      this.http?.wake();
      return;
    }
    this.hiddenSince = null;
    this.onActivity();
    this.http?.wake();
  };

  /**
   * Withdraw the cursor while the tab is hidden or idle. A withdrawn state is never
   * renewed, so a background tab sends nothing but auto-answered pings and the page's
   * Durable Object can hibernate even with several tabs open. The state comes back
   * unchanged on the next input or when the tab is shown again.
   */
  private park() {
    const state = this.awareness.getLocalState();
    if (this.parked || !state) return;
    this.parked = state;
    this.awareness.setLocalState(null);
  }

  private unpark() {
    const state = this.parked;
    if (!state) return;
    this.parked = null;
    this.awareness.setLocalState(state);
  }

  /** Replaces y-protocols' 3s check: slower renewal, longer peer timeout, idle parking. */
  private checkAwareness() {
    const now = Date.now();
    const hiddenFor = this.hiddenSince === null ? 0 : now - this.hiddenSince;
    if (hiddenFor >= HIDDEN_PARK_MS || now - this.lastActivity >= IDLE_PARK_MS) this.park();
    const local = this.awareness.getLocalState();
    if (local && now - this.localUpdatedAt >= AWARENESS_RENEW_MS && this.hasPeers())
      this.awareness.setLocalState(local);
    // Our own clock rather than y-protocols' meta.lastUpdated, so a renewal and a timeout
    // are measured the same way on every client.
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
    if (this.transport === "http") {
      this.http?.wake();
      return;
    }
    const state = this.socket?.readyState;
    if (state === WebSocket.CONNECTING || state === WebSocket.OPEN) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.retries = 0;
    this.connect();
  };

  private setStatus(status: ConnectionStatus, reason?: string) {
    this.status = status;
    this.reason = reason;
    for (const listener of this.statusListeners) listener(status, reason);
  }

  onStatus(listener: (status: ConnectionStatus, reason?: string) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status, this.reason);
    return () => this.statusListeners.delete(listener);
  }

  onSynced(listener: () => void): () => void {
    this.syncedListeners.add(listener);
    if (this.synced) listener();
    return () => this.syncedListeners.delete(listener);
  }

  private markSynced() {
    // Every connection decides afresh: a page restored from Trash reconnects writable.
    if (!this.authSeen) this.offline?.setReadOnly(false);
    if (this.synced) return;
    this.synced = true;
    this.offline?.markSynced();
    for (const listener of this.syncedListeners) listener();
  }

  onCustom(listener: CustomEventHandler): () => void {
    this.customListeners.add(listener);
    return () => this.customListeners.delete(listener);
  }

  private connect() {
    if (this.closed || this.transport === "http") return;
    this.setStatus("connecting");
    const socket = new WebSocket(this.url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    this.opened = false;
    this.authSeen = false;
    let socketSynced = false;

    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.opened = true;
      this.setStatus("connected");
      this.startPing(socket);
      this.syncTimer = setTimeout(() => {
        this.syncTimer = null;
        if (socket === this.socket && !socketSynced)
          socket.close(CLOSE_SYNC_TIMEOUT, "sync timeout");
      }, SYNC_TIMEOUT_MS);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      socket.send(encoding.toUint8Array(encoder));

      if (this.awareness.getLocalState()) {
        const awarenessEncoder = encoding.createEncoder();
        encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          awarenessEncoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        );
        socket.send(encoding.toUint8Array(awarenessEncoder));
      }
    };

    socket.onmessage = (event) => {
      if (socket !== this.socket || typeof event.data === "string") return;
      const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
        if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder));
        if (syncType === syncProtocol.messageYjsSyncStep2 && !socketSynced) {
          socketSynced = true;
          this.socketFailures = 0;
          if (this.syncTimer) clearTimeout(this.syncTimer);
          this.syncTimer = null;
          this.healthyTimer = setTimeout(() => {
            this.healthyTimer = null;
            this.retries = 0;
          }, HEALTHY_AFTER_MS);
          this.markSynced();
        }
      } else if (type === MESSAGE_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          this.awareness,
          decoding.readVarUint8Array(decoder),
          "remote",
        );
      } else if (type === MESSAGE_AUTH) {
        decoding.readVarUint(decoder);
        this.authSeen = true;
        this.offline?.setReadOnly(true);
        this.setStatus("readonly", decoding.readVarString(decoder));
      } else if (type === MESSAGE_CUSTOM) {
        const name = decoding.readVarString(decoder);
        let payload: unknown = null;
        try {
          payload = JSON.parse(decoding.readVarString(decoder));
        } catch {}
        for (const listener of this.customListeners) listener(name, payload);
      }
    };

    socket.onclose = (event) => {
      if (socket !== this.socket || this.closed) return;
      this.stopPing();
      if (this.syncTimer) clearTimeout(this.syncTimer);
      if (this.healthyTimer) clearTimeout(this.healthyTimer);
      this.syncTimer = null;
      this.healthyTimer = null;
      if (event.code === CLOSE_ACCESS_ENDED) {
        this.revoke();
        return;
      }
      if (event.code === CLOSE_WORKSPACE_UNAVAILABLE) {
        this.halt(event.reason || WORKSPACE_UNAVAILABLE);
        return;
      }
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      // What a blocking proxy looks like: the upgrade never completes, or it does and the
      // frames never arrive. A socket that opens and later drops is a blip, not a block.
      if (!this.opened || (!socketSynced && event.code === CLOSE_SYNC_TIMEOUT))
        this.socketFailures++;
      if (online && this.socketFailures >= FAILURES_BEFORE_PROBE) {
        // Probing also checks access, which is what a lone failed open used to do.
        void this.detectBlocked();
      } else if (!this.opened && online) void this.probeAccess();
      this.setStatus("disconnected");
      this.retries++;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.connect();
      }, reconnectDelay(this.retries));
    };

    socket.onerror = () => socket.close();
  }

  private send(data: Uint8Array) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
  }

  setUser(user: { name: string; color: string; avatarUrl?: string | null; id: string }) {
    if (this.parked) this.parked = { ...this.parked, user };
    else this.awareness.setLocalStateField("user", user);
  }

  destroy() {
    this.closed = true;
    this.clearTimers();
    this.stopHttp();
    this.offHealth?.();
    this.offHealth = null;
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer);
    this.awarenessTimer = null;
    if (this.checkTimer) clearInterval(this.checkTimer);
    this.checkTimer = null;
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("change", this.onAwarenessChange);
    this.awareness.off("update", this.onAwarenessUpdate);
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeunload", this.onUnload);
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("pagehide", this.onPageHide);
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, this.onActivity);
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", this.onVisibility);
    }
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy");
    this.socket?.close();
    this.offline?.destroy();
    this.awareness.destroy();
  }
}
