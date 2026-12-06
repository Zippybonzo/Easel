import {
  type HttpSyncResponse,
  REQ_DO,
  REQ_HEARTBEAT,
  REQ_INIT,
  REQ_LEAVE,
  RES_LOCKED,
  RES_READONLY,
  RES_VIA_DO,
  awarenessClientIds,
  decodeSyncResponse,
  encodeSyncRequest,
} from "@/lib/collab-http";
import * as awarenessProtocol from "y-protocols/awareness";
import * as Y from "yjs";

/**
 * Page collaboration over plain HTTP, for browsers whose network blocks WebSockets.
 *
 * Two modes, picked from what the server says about who else is on the page:
 *
 * * **Solo** (nobody else): local edits are saved every few seconds straight to D1 by the
 *   Worker. The page's Durable Object is never woken, so it stays hibernated (or evicted)
 *   until someone joins. A slow poll, answered from one D1 read, notices that someone has.
 * * **Collab** (someone else is here, over a socket or over HTTP): edits, cursors and the
 *   peers' changes go through the page's Durable Object, the same place a socket's do, so
 *   nothing can diverge. The cadence follows activity: about once a second while typing, every
 *   few seconds while anything is changing, then slower, and once things are quiet only a
 *   Worker-side check of the page's revision (no object wake) with an occasional object sync
 *   to keep cursors fresh. A hidden or idle tab stops asking altogether.
 *
 * Every timing below is a trade between how live it feels and how often the object is woken;
 * see docs/architecture.md ("HTTP fallback") for the numbers.
 */

/** Solo: save this long after the last edit, and at least this often while typing continues. */
export const SOLO_SAVE_DEBOUNCE_MS = 4_000;
export const SOLO_SAVE_MAX_WAIT_MS = 20_000;
/** Solo: how often to ask (from D1, not the object) whether anyone has joined. */
export const SOLO_POLL_MS = 30_000;
export const SOLO_IDLE_POLL_MS = 120_000;
/** Collab: edits are sent this long after the last keystroke, at most this long after the first. */
export const COLLAB_SAVE_DEBOUNCE_MS = 800;
export const COLLAB_SAVE_MAX_WAIT_MS = 2_500;
/** Collab: a cursor move on its own is sent at most this often. */
export const COLLAB_CURSOR_MS = 3_000;
/** Collab: object syncs while something changed recently ("hot"), or less recently ("warm"). */
export const COLLAB_HOT_MS = 4_000;
export const COLLAB_HOT_WINDOW_MS = 30_000;
export const COLLAB_WARM_MS = 12_000;
export const COLLAB_WARM_WINDOW_MS = 3 * 60_000;
/** Collab, quiet: Worker-only revision checks, plus an object sync this often for cursors. */
export const COLLAB_LITE_POLL_MS = 20_000;
export const COLLAB_REFRESH_MS = 60_000;
export const COLLAB_IDLE_POLL_MS = 60_000;
/** Presence rows are renewed this often; the server forgets a client after 150s. */
export const HEARTBEAT_MS = 50_000;
/** Consecutive "nobody else here" answers before a collaborating client goes back to solo. */
const SOLO_AFTER_EMPTY = 2;
const MAX_BACKOFF_MS = 60_000;
/** Browsers refuse keepalive bodies over 64 KB. */
const KEEPALIVE_LIMIT = 60 * 1024;

export type HttpSyncHost = {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  /** Origin used for updates applied from the server, so they are not sent back. */
  origin: unknown;
  isHidden(): boolean;
  isIdle(): boolean;
  /** First good answer of a session (the document now matches the server). */
  onSynced(): void;
  onConnected(): void;
  onDisconnected(): void;
  onReadOnly(reason: string): void;
  onRevoked(): void;
  onHalt(reason: string): void;
  onCustom(event: string, payload: unknown): void;
};

export type HttpSyncOptions = {
  url?: string;
  fetch?: typeof fetch;
  now?: () => number;
  headers?: () => Record<string, string>;
};

type Kind = "do" | "worker";

export class HttpSync {
  mode: "solo" | "collab" = "solo";
  peers = 0;
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly headers: () => Record<string, string>;
  private pending: Uint8Array[] = [];
  private pendingSince = 0;
  private lastLocalEdit = 0;
  private lastChange = 0;
  private lastDoSync = 0;
  private lastRequest = 0;
  private lastHeartbeat = 0;
  private awarenessDirty = false;
  private inflight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private initialised = false;
  private synced = false;
  /** After a mode change or a mismatch: send everything the server's state vector lacks. */
  private fullPush = true;
  private serverStateVector: Uint8Array | null = null;
  private rev = "";
  private emptyAnswers = 0;
  private failures = 0;
  private healthy = false;
  private lastFullPush = 0;
  private locked: boolean | null = null;
  private readOnlyReason: string | null = null;
  private eventEpoch = "";
  private eventSeq = 0;
  private heartbeats = false;

  constructor(
    private readonly host: HttpSyncHost,
    pageId: string,
    options: HttpSyncOptions = {},
  ) {
    this.url = options.url ?? `/collab/page/${pageId}`;
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.headers = options.headers ?? (() => ({}));
    // The first presence row is written about 20s in, not at once: a connection opened on
    // hover that no editor claims (./pool.ts) then leaves nothing behind to clean up.
    this.lastHeartbeat = this.now() - HEARTBEAT_MS + 20_000;
    host.doc.on("update", this.onDocUpdate);
    this.schedule(0);
  }

  // ----- inputs -------------------------------------------------------------------------

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this.host.origin || this.stopped) return;
    const now = this.now();
    if (!this.pending.length) this.pendingSince = now;
    this.pending.push(update);
    this.lastLocalEdit = now;
    this.lastChange = now;
    this.replan();
  };

  /** The local cursor or selection changed (only relayed while collaborating). */
  awarenessChanged(): void {
    if (this.mode !== "collab" || this.stopped) return;
    this.awarenessDirty = true;
    this.replan();
  }

  /** Visibility or activity changed: send what is pending, or resume polling. */
  wake(): void {
    if (this.stopped) return;
    if (this.host.isHidden()) {
      if (this.pending.length && !this.inflight) this.schedule(0);
      return;
    }
    // Back on the page: catch up at once.
    this.schedule(0);
  }

  hasPending(): boolean {
    return this.pending.length > 0 || this.inflight;
  }

  // ----- planning -----------------------------------------------------------------------

  private replan(): void {
    if (this.stopped || this.inflight) return;
    const plan = this.plan();
    if (plan === null) {
      this.clearTimer();
      return;
    }
    this.schedule(plan);
  }

  /** Milliseconds until the next request, or null for none until something happens. */
  plan(): number | null {
    const now = this.now();
    if (!this.initialised) return 0;
    if (this.failures) return null; // the retry timer owns the schedule
    const hidden = this.host.isHidden();
    const idle = this.host.isIdle();
    const due = (at: number) => Math.max(0, at - now);

    if (this.pending.length) {
      if (hidden) return 0;
      const [debounce, maxWait] =
        this.mode === "collab"
          ? [COLLAB_SAVE_DEBOUNCE_MS, COLLAB_SAVE_MAX_WAIT_MS]
          : [SOLO_SAVE_DEBOUNCE_MS, SOLO_SAVE_MAX_WAIT_MS];
      return due(Math.min(this.lastLocalEdit + debounce, this.pendingSince + maxWait));
    }
    // Hand over what the server lacks (offline edits from an earlier visit, say) soon, but
    // never in a loop if it keeps turning up short.
    if (this.fullPush && this.serverStateVector) return due(this.lastFullPush + 10_000);
    if (hidden) return null;

    if (this.mode === "solo")
      return due(this.lastRequest + (idle ? SOLO_IDLE_POLL_MS : SOLO_POLL_MS));

    if (idle) return due(this.lastRequest + COLLAB_IDLE_POLL_MS);
    if (this.awarenessDirty) return due(this.lastDoSync + COLLAB_CURSOR_MS);
    const since = now - this.lastChange;
    if (since < COLLAB_HOT_WINDOW_MS) return due(this.lastDoSync + COLLAB_HOT_MS);
    if (since < COLLAB_WARM_WINDOW_MS) return due(this.lastDoSync + COLLAB_WARM_MS);
    return due(
      Math.min(this.lastRequest + COLLAB_LITE_POLL_MS, this.lastDoSync + COLLAB_REFRESH_MS),
    );
  }

  /** What the next request should be: a Durable Object sync or a Worker-only one. */
  private kind(): Kind {
    if (this.mode !== "collab") return "worker";
    if (this.pending.length || this.awarenessDirty || this.fullPush) return "do";
    if (this.host.isIdle()) return "worker";
    const now = this.now();
    if (now - this.lastChange < COLLAB_WARM_WINDOW_MS) return "do";
    return now - this.lastDoSync >= COLLAB_REFRESH_MS ? "do" : "worker";
  }

  private schedule(delay: number): void {
    this.clearTimer();
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ----- requests -----------------------------------------------------------------------

  private buildUpdate(): Uint8Array {
    const parts = [...this.pending];
    if (this.fullPush && this.serverStateVector)
      parts.push(Y.encodeStateAsUpdate(this.host.doc, this.serverStateVector));
    if (!parts.length) return new Uint8Array(0);
    return parts.length === 1 ? parts[0]! : Y.mergeUpdates(parts);
  }

  private body(
    kind: Kind,
    extraFlags = 0,
  ): { bytes: Uint8Array; sent: Uint8Array[]; pushed: boolean; heartbeat: boolean } {
    let flags = extraFlags;
    if (!this.initialised) flags |= REQ_INIT;
    if (kind === "do") flags |= REQ_DO;
    // The presence row is what other HTTP clients' "is anyone else here" check reads.
    const heartbeat = this.now() - this.lastHeartbeat >= HEARTBEAT_MS;
    if (heartbeat) flags |= REQ_HEARTBEAT;
    const pushed = this.fullPush && !!this.serverStateVector;
    const update = this.buildUpdate();
    const awareness =
      kind === "do" && this.host.awareness.meta.has(this.host.doc.clientID)
        ? awarenessProtocol.encodeAwarenessUpdate(this.host.awareness, [this.host.doc.clientID])
        : new Uint8Array(0);
    return {
      bytes: encodeSyncRequest({
        flags,
        clientId: this.host.doc.clientID,
        rev: this.rev,
        stateVector: Y.encodeStateVector(this.host.doc),
        update,
        awareness,
        eventEpoch: this.eventEpoch,
        eventSeq: this.eventSeq,
      }),
      sent: this.pending,
      pushed,
      heartbeat,
    };
  }

  async run(): Promise<void> {
    if (this.stopped || this.inflight) return;
    const kind = this.kind();
    const { bytes, sent, pushed, heartbeat } = this.body(kind);
    this.pending = [];
    this.inflight = true;
    const sentAt = this.now();
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        body: bytes as Uint8Array<ArrayBuffer>,
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream", ...this.headers() },
        keepalive: this.host.isHidden() && bytes.byteLength <= KEEPALIVE_LIMIT,
      });
    } catch {
      this.inflight = false;
      this.restore(sent);
      this.fail();
      return;
    }
    this.inflight = false;
    if (this.stopped) return;
    if (res.status === 404 || res.status === 403) {
      this.stop();
      this.host.onRevoked();
      return;
    }
    if (res.status === 401) {
      this.stop();
      this.host.onHalt("Your session has expired. Sign in again to keep editing");
      return;
    }
    if (res.status === 410) {
      this.stop();
      this.host.onHalt("This workspace is unavailable");
      return;
    }
    const decoded = res.ok ? decodeSyncResponse(new Uint8Array(await res.arrayBuffer())) : null;
    if (!decoded) {
      this.restore(sent);
      this.fail();
      return;
    }
    this.lastRequest = sentAt;
    if (heartbeat) {
      this.lastHeartbeat = sentAt;
      this.heartbeats = true;
    }
    if (kind === "do") {
      this.lastDoSync = sentAt;
      this.awarenessDirty = false;
    }
    if (pushed) {
      this.fullPush = false;
      this.lastFullPush = sentAt;
    }
    this.apply(decoded, kind);
    this.failures = 0;
    if (!this.healthy) {
      this.healthy = true;
      if (!this.readOnlyReason) this.host.onConnected();
    }
    this.initialised = true;
    if (!this.synced) {
      this.synced = true;
      this.host.onSynced();
    }
    this.replan();
  }

  private restore(sent: Uint8Array[]): void {
    if (!sent.length) return;
    if (!this.pending.length) this.pendingSince = this.now();
    this.pending = [...sent, ...this.pending];
  }

  private fail(): void {
    this.failures++;
    if (this.healthy || this.failures === 1) this.host.onDisconnected();
    this.healthy = false;
    const ceiling = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.failures, 6));
    this.schedule(Math.round(ceiling / 2 + Math.random() * (ceiling / 2)));
  }

  private apply(res: HttpSyncResponse, kind: Kind): void {
    const { doc, awareness, origin } = this.host;
    if (res.diff.byteLength > 2) {
      const before = Y.encodeStateVector(doc);
      Y.applyUpdate(doc, res.diff, origin);
      if (!sameBytes(before, Y.encodeStateVector(doc))) this.lastChange = this.now();
    }
    if (res.stateVector.byteLength) this.serverStateVector = res.stateVector;
    if (res.rev && this.rev && res.rev !== this.rev) this.lastChange = this.now();
    if (res.rev) this.rev = res.rev;

    // The server has fewer of our own updates than we made: something was lost (a save that
    // raced the object waking up, say). Send everything it lacks with the next request.
    if (this.serverStateVector && !(res.flags & RES_READONLY) && !this.pending.length) {
      const server = Y.decodeStateVector(this.serverStateVector).get(doc.clientID) ?? 0;
      if (server < Y.getState(doc.store, doc.clientID)) this.fullPush = true;
    }

    if (res.flags & RES_VIA_DO) this.applyAwareness(res.awareness);
    for (const { event, payload } of res.events) this.host.onCustom(event, payload);
    if (res.eventEpoch) {
      this.eventEpoch = res.eventEpoch;
      this.eventSeq = res.eventSeq;
    }

    const locked = !!(res.flags & RES_LOCKED);
    if (this.locked !== null && locked !== this.locked)
      this.host.onCustom("lock_changed", { locked });
    this.locked = locked;
    if (res.flags & RES_READONLY) {
      this.readOnlyReason = res.reason || "You have view-only access";
      this.host.onReadOnly(this.readOnlyReason);
    } else if (this.readOnlyReason && !locked) {
      this.readOnlyReason = null;
      this.host.onConnected();
    }

    this.peers = res.peers;
    if (res.peers > 0) {
      this.emptyAnswers = 0;
      if (this.mode === "solo") {
        this.mode = "collab";
        this.lastChange = this.now();
        // The object may not have what we saved through the Worker: a full exchange first.
        this.fullPush = true;
        this.lastDoSync = 0;
      }
    } else if (this.mode === "collab" && ++this.emptyAnswers >= SOLO_AFTER_EMPTY) {
      this.mode = "solo";
      this.emptyAnswers = 0;
      this.dropPeers(new Set());
    }
    if (kind === "worker" && this.mode === "solo") this.dropPeers(new Set());
  }

  /** The object answers with every state it holds: anyone it no longer has has left. */
  private applyAwareness(update: Uint8Array): void {
    const { awareness, doc } = this.host;
    const present = new Set<number>();
    if (update.byteLength) {
      try {
        awarenessProtocol.applyAwarenessUpdate(awareness, update, "remote");
        for (const id of awarenessClientIds(update) ?? []) present.add(id);
      } catch {}
    }
    present.add(doc.clientID);
    this.dropPeers(present);
  }

  private dropPeers(keep: Set<number>): void {
    const { awareness, doc } = this.host;
    const gone = [...awareness.getStates().keys()].filter(
      (id) => id !== doc.clientID && !keep.has(id),
    );
    if (!gone.length) return;
    awarenessProtocol.removeAwarenessStates(awareness, gone, "remote");
    // Forget their clocks too, so the same state is accepted if they turn up again.
    for (const id of gone) awareness.meta.delete(id);
  }

  // ----- teardown -----------------------------------------------------------------------

  private stop(): void {
    this.stopped = true;
    this.clearTimer();
    this.host.doc.off("update", this.onDocUpdate);
  }

  /**
   * The tab is closing or the editor unmounting: hand over anything unsaved and tell the
   * server we have gone, in one request that survives the page unloading where it can.
   */
  destroy(): void {
    if (this.stopped) return;
    const owesServer = this.pending.length > 0 || this.heartbeats || this.mode === "collab";
    const kind: Kind = this.mode === "collab" ? "do" : "worker";
    const { bytes } = owesServer && this.initialised ? this.body(kind, REQ_LEAVE) : { bytes: null };
    this.stop();
    if (!bytes) return;
    try {
      void this.fetchImpl(this.url, {
        method: "POST",
        body: bytes as Uint8Array<ArrayBuffer>,
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream", ...this.headers() },
        keepalive: bytes.byteLength <= KEEPALIVE_LIMIT,
      }).catch(() => {});
    } catch {}
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}
