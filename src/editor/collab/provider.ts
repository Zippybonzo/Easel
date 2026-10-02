"use client";

import { workspaceHeaders } from "@/lib/fetcher";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { OfflineDoc } from "./offline";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_AUTH = 2;
const MESSAGE_CUSTOM = 5;

const CLOSE_WORKSPACE_UNAVAILABLE = 1008;
const CLOSE_SYNC_TIMEOUT = 4000;
const CLOSE_ACCESS_ENDED = 4403;

const AWARENESS_DELAY_MS = 100;
const PING_INTERVAL_MS = 30_000;
const SYNC_TIMEOUT_MS = 15_000;
const HEALTHY_AFTER_MS = 10_000;
const MAX_RETRY_DELAY_MS = 30_000;

const ACCESS_ENDED = "Your access to this page has ended";
const WORKSPACE_UNAVAILABLE = "This workspace is unavailable";
const SESSION_EXPIRED = "Your session has expired. Sign in again to keep editing";

export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "readonly";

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
  private localChanged = false;
  private pendingAwareness = new Set<number>();
  private statusListeners = new Set<(status: ConnectionStatus, reason?: string) => void>();
  private customListeners = new Set<CustomEventHandler>();
  private syncedListeners = new Set<() => void>();
  private offline: OfflineDoc | null = null;
  private pageId: string;
  private opened = false;
  private probing = false;
  private authSeen = false;
  status: ConnectionStatus = "connecting";
  reason: string | undefined;
  synced = false;

  constructor(pageId: string, doc?: Y.Doc, userId?: string) {
    this.pageId = pageId;
    this.doc = doc ?? new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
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
      if (userId) {
        this.offline = new OfflineDoc(pageId, this.doc, userId);
        void this.offline.ready.then(() => this.connect());
      } else this.connect();
    }
  }

  get hasLocal() {
    return !!this.offline?.hasLocal && !this.offline.localReadOnly;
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
    this.socket?.close();
    this.setStatus("readonly", reason);
  }

  private revoke() {
    void this.offline?.wipe();
    this.halt(ACCESS_ENDED);
  }

  private async probeAccess() {
    if (this.probing || typeof fetch === "undefined") return;
    this.probing = true;
    try {
      const res = await fetch(`/api/pages/${this.pageId}?summary=1`, {
        headers: workspaceHeaders(),
        credentials: "same-origin",
      });
      if (this.closed) return;
      if (res.status === 403 || res.status === 404) this.revoke();
      else if (res.status === 401) this.halt(SESSION_EXPIRED);
    } catch {
    } finally {
      this.probing = false;
    }
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.send(encoding.toUint8Array(encoder));
  };

  private onAwarenessChange = ({ added }: { added: number[] }, origin: unknown) => {
    if (origin !== "remote") {
      this.localChanged = true;
      return;
    }
    // Someone joined. The Durable Object forgets awareness when it hibernates, so they
    // may not have our state yet; we no longer renew it while alone (see below).
    if (added.some((id) => id !== this.doc.clientID) && this.awareness.getLocalState()) {
      this.pendingAwareness.add(this.doc.clientID);
      this.awarenessTimer ??= setTimeout(() => this.flushAwareness(), AWARENESS_DELAY_MS);
    }
  };

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === "remote") return;
    const renewal = !this.localChanged && !added.length && !removed.length;
    this.localChanged = false;
    // y-protocols re-sends an unchanged state every 15s so peers do not time it out.
    // With nobody else here that message only wakes the page's Durable Object from
    // hibernation, so an idle tab would keep the object resident indefinitely.
    if (renewal && this.awareness.getStates().size <= 1) return;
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

  private onUnload = () => {
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "unload");
  };

  private onOnline = () => {
    if (this.closed) return;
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
    if (this.synced) return;
    this.synced = true;
    if (!this.authSeen) this.offline?.setReadOnly(false);
    this.offline?.markSynced();
    for (const listener of this.syncedListeners) listener();
  }

  onCustom(listener: CustomEventHandler): () => void {
    this.customListeners.add(listener);
    return () => this.customListeners.delete(listener);
  }

  private connect() {
    if (this.closed) return;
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
      if (!this.opened && typeof navigator !== "undefined" && navigator.onLine !== false)
        void this.probeAccess();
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
    this.awareness.setLocalStateField("user", user);
  }

  destroy() {
    this.closed = true;
    this.clearTimers();
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer);
    this.awarenessTimer = null;
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("change", this.onAwarenessChange);
    this.awareness.off("update", this.onAwarenessUpdate);
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeunload", this.onUnload);
      window.removeEventListener("online", this.onOnline);
    }
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy");
    this.socket?.close();
    this.offline?.destroy();
    this.awareness.destroy();
  }
}
