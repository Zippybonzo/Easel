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

export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "readonly";

export type CustomEventHandler = (event: string, payload: unknown) => void;

export class EaselProvider {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  private socket: WebSocket | null = null;
  private url: string;
  private retries = 0;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private statusListeners = new Set<(status: ConnectionStatus, reason?: string) => void>();
  private customListeners = new Set<CustomEventHandler>();
  private syncedListeners = new Set<() => void>();
  private offline: OfflineDoc | null = null;
  private pageId: string;
  private opened = false;
  private probing = false;
  private authSeen = false;
  status: ConnectionStatus = "connecting";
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
    this.awareness.on("update", this.onAwarenessUpdate);
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", this.onUnload);
      if (userId) {
        this.offline = new OfflineDoc(pageId, this.doc, userId);
        void this.offline.ready.then(() => this.connect());
      } else this.connect();
    }
  }

  get hasLocal() {
    return !!this.offline?.hasLocal && !this.offline.localReadOnly;
  }

  private revoke() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    void this.offline?.wipe();
    this.socket?.close();
    this.setStatus("readonly", "Your access to this page has ended");
  }

  private async probeAccess() {
    if (this.probing || typeof fetch === "undefined") return;
    this.probing = true;
    try {
      const res = await fetch(`/api/pages/${this.pageId}?summary=1`, {
        headers: workspaceHeaders(),
        credentials: "same-origin",
      });
      if (!this.closed && (res.status === 403 || res.status === 404)) this.revoke();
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

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === "remote") return;
    const changed = [...added, ...updated, ...removed];
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
    );
    this.send(encoding.toUint8Array(encoder));
  };

  private onUnload = () => {
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "unload");
  };

  private setStatus(status: ConnectionStatus, reason?: string) {
    this.status = status;
    for (const listener of this.statusListeners) listener(status, reason);
  }

  onStatus(listener: (status: ConnectionStatus, reason?: string) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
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

    socket.onopen = () => {
      this.opened = true;
      this.retries = 0;
      this.setStatus("connected");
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
      if (typeof event.data === "string") return;
      const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
        if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder));
        if (syncType === syncProtocol.messageYjsSyncStep2) this.markSynced();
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
      if (this.closed) return;
      if (event.code === 4403) {
        this.revoke();
        return;
      }
      if (!this.opened && typeof navigator !== "undefined" && navigator.onLine !== false)
        void this.probeAccess();
      this.setStatus("disconnected");
      this.retries++;
      this.timer = setTimeout(
        () => this.connect(),
        Math.min(30000, 500 * 2 ** Math.min(this.retries, 6)),
      );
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
    if (this.timer) clearTimeout(this.timer);
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwarenessUpdate);
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", this.onUnload);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy");
    this.socket?.close();
    this.offline?.destroy();
    this.awareness.destroy();
  }
}
