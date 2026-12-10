import { DurableObject } from "cloudflare:workers";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import {
  type HttpSyncEvent,
  REQ_DO,
  REQ_LEAVE,
  RES_LOCKED,
  RES_READONLY,
  RES_VIA_DO,
  awarenessClientIds,
  decodeSyncRequest,
  encodeSyncResponse,
} from "../../lib/collab-http";
import type { EaselEnv } from "../cf";
import { captureSessionVersion } from "../db/queries/version-capture";
import { reminderStatements } from "../reminders/extract";
import {
  ACTIVE_WORKSPACE_GUARD,
  VERSION_INTERVAL_MS,
  deriveSnapshot,
  writeBlockIndex,
} from "./snapshot";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

/** An agent writing on the page, shown to collaborators as an AI cursor. */
type AgentPresence = { id: string; name: string; color: string; agentId?: string | null };
const MESSAGE_AUTH = 2;
const MESSAGE_CUSTOM = 5;
/** Room data delta: `{ e: epoch, s: seq, d: delta }`, stamped here, authored by the server. */
const MESSAGE_ROOM_DATA = 6;

/**
 * Compaction bounds. Replaying the update log is the whole cost of waking from
 * hibernation, so we keep it short in both entries and bytes: whichever trips first
 * collapses the log to a single state blob.
 */
const COMPACT_EVERY = 50;
const COMPACT_BYTES = 256 * 1024;
const MAX_ROW_BYTES = 1024 * 1024;

/**
 * SQLite storage bills every row written, and each logged update is written twice (inserted,
 * then deleted by the next compaction or snapshot). A typist sends one update per keystroke,
 * so the log takes them a burst at a time: the first update after a quiet spell is written at
 * once, and later ones are held and written as one merged row this long after the first of
 * them. Every update is still applied and relayed the moment it arrives. The pending timer
 * keeps the object from hibernating while anything is held (hibernation would drop it with
 * sockets still open); anything else that drops the object closes its sockets, and the
 * writers' sync on reconnect hands the held updates back.
 */
const PERSIST_COALESCE_MS = 1000;
const PERSIST_COALESCE_BYTES = 64 * 1024;

/**
 * D1 gets a snapshot this long after the last edit, and at least this often while edits
 * keep arriving. Every snapshot rebuilds the block tree, rewrites the page's document
 * row and requeues search indexing, so a steady typist should not pay that every few seconds.
 */
const SNAPSHOT_DEBOUNCE_MS = 3000;
const SNAPSHOT_MAX_WAIT_MS = 20_000;
/** A file reference is a 26-character id; anything shorter cannot carry one. */
const MIN_CLAIM_BYTES = 26;
const CLAIMS_PER_JOB = 500;

const CLIENT_EVENTS: ReadonlySet<string> = new Set();

const REFUSAL_BACKOFF_MS = 30_000;

class WorkspaceUnavailable extends Error {}

/** Origin of updates that arrived over the HTTP fallback (see `httpSync`). */
class HttpOrigin {
  constructor(readonly userId: string) {}
}

/** An HTTP client that is collaborating here, remembered in memory only. */
type HttpClient = { userId: string; seen: number };
/** HTTP clients sync at least every minute while active; silent for this long, they have gone. */
const HTTP_CLIENT_TTL_MS = 90_000;
/** Custom events kept for HTTP clients, which have no socket to receive them on. */
const HTTP_EVENT_LOG = 20;

type Attachment = {
  userId: string;
  role: string;
  name: string;
  color: string;
  /** Awareness client ids owned by this socket, kept here so they survive hibernation. */
  clients?: number[];
  memberCheckedAt?: number;
  /** Set on sockets of a shared room (`db:<id>` / `base:<id>`), which never load a document. */
  room?: { kind: "db" | "base"; id: string };
  /** Room sockets: last awareness clock per client id, so a close can be announced after hibernation. */
  clocks?: Record<number, number>;
};

/** Awareness and room events are tiny; anything bigger is not from our client. */
const ROOM_MAX_AWARENESS_BYTES = 16 * 1024;
const ROOM_MAX_EVENT_BYTES = 12 * 1024;

const MEMBERSHIP_RECHECK_MS = 5 * 60_000;
const TRASHED_REASON = "This page is in Trash. Restore it to edit.";
/** A room's occupancy row is re-asserted at most this often, to heal a lost row. */
const OCCUPANCY_REASSERT_MS = 10 * 60_000;

type DocumentRow = { yjs_state: ArrayBuffer | null; snapshot_json: string | null };

const isSocket = (origin: unknown): origin is WebSocket =>
  !!origin && typeof origin === "object" && "serializeAttachment" in origin;

const joinParts = (rows: Record<string, SqlStorageValue>[]): Uint8Array => {
  const parts = rows.map((row) => new Uint8Array(row.bytes as ArrayBuffer));
  const out = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

export class PageDocument extends DurableObject<EaselEnv> {
  private doc: Y.Doc | null = null;
  private loading: Promise<Y.Doc> | null = null;
  private awareness: awarenessProtocol.Awareness | null = null;
  private pageId: string | null = null;
  private updatesSinceCompact = 0;
  private bytesSinceCompact = 0;
  private dirty = false;
  private locked = false;
  // Set while the page is in Trash, so tabs that were open before it was trashed stop writing.
  private archived = false;
  private seeded = false;
  /** Set once a snapshot held anything: a page that ever had a body is never discarded as unused. */
  private hadContent = false;
  private lastVersionAt = 0;
  private hadEditors = false;
  private lastEditor: string | null = null;
  /** Mirrors the scheduled alarm so the hot path never touches storage to check it. */
  private alarmAt = 0;
  /** In memory only: after an eviction both read 0, which makes a pending alarm write at once. */
  private lastEditAt = 0;
  /** Room deltas: a fresh epoch per wake, because the counter restarts after hibernation. */
  private readonly roomEpoch = Math.random().toString(36).slice(2, 10);
  private roomSeq = 0;
  /** When this room's occupancy row was last asserted (0 = not occupied). Mirrors storage. */
  private occupiedAt = 0;
  private dirtySince = 0;
  private workspaceCheckedAt = 0;
  private refusedUntil = 0;
  private indexedTextHash: string | null = null;
  private blockIndexHash: string | null = null;
  private remindersHash: string | null = null;
  /** Updates applied and relayed but not yet in the log (see PERSIST_COALESCE_MS). */
  private held: Uint8Array[] = [];
  private heldBytes = 0;
  private heldUser: string | null = null;
  private heldTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the log was last written, so the first update after a quiet spell goes in at once. */
  private loggedAt = 0;
  /**
   * Highest `page_http_updates` row merged into the document at load (saves the Worker made
   * while this object slept). The rows are deleted by the next snapshot, in the same batch.
   */
  private httpMergedSeq = 0;
  private httpClients = new Map<number, HttpClient>();
  private readonly eventEpoch = Math.random().toString(36).slice(2, 10);
  private eventSeq = 0;
  private eventLog: (HttpSyncEvent & { seq: number })[] = [];

  private trace(event: string, data?: Record<string, unknown>): void {
    if (this.env.EASEL_PERF_LOG === "1")
      console.log(`[perf-do] ${JSON.stringify({ t: Date.now(), do: "page", event, ...data })}`);
  }

  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    this.trace("wake");
    // Answered by the runtime without waking the object: keepalive pings from idle
    // tabs are the most common inbound message, and they should cost nothing.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, bytes BLOB, ts TEXT, user_id TEXT)",
      );
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS base (part INTEGER PRIMARY KEY, bytes BLOB)",
      );
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS file_claims (seq INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT, user_id TEXT, UNIQUE (file_id, user_id))",
      );
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)",
      );
      const meta = await this.ctx.storage.get<any>([
        "pageId",
        "lastVersionAt",
        "dirty",
        "locked",
        "archived",
        "seeded",
        "occupiedAt",
        "hadContent",
      ]);
      this.occupiedAt = (meta.get("occupiedAt") as number | undefined) ?? 0;
      this.pageId = (meta.get("pageId") as string | undefined) ?? null;
      this.lastVersionAt = (meta.get("lastVersionAt") as number | undefined) ?? 0;
      this.dirty = (meta.get("dirty") as boolean | undefined) ?? false;
      this.locked = (meta.get("locked") as boolean | undefined) ?? false;
      this.archived = (meta.get("archived") as boolean | undefined) ?? false;
      this.seeded = (meta.get("seeded") as boolean | undefined) ?? false;
      this.hadContent = (meta.get("hadContent") as boolean | undefined) ?? false;
      this.alarmAt = (await this.ctx.storage.getAlarm()) ?? 0;
    });
  }

  private async ensureDoc(pageId: string): Promise<Y.Doc> {
    if (this.doc) return this.doc;
    if (!this.loading)
      this.loading = this.loadDoc(pageId).finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /**
   * Checked on every document load (one D1 read), which also says whether the Worker saved
   * edits over HTTP while this object slept (see src/server/collab/http-sync.ts).
   */
  private async checkWorkspace(pageId: string): Promise<{ httpPending: boolean }> {
    const row = await this.env.DB.prepare(
      "SELECT w.status AS status, EXISTS (SELECT 1 FROM page_http_updates u WHERE u.page_id = p.id) AS pending FROM pages p JOIN workspace w ON w.id = p.workspace_id WHERE p.id = ?",
    )
      .bind(pageId)
      .first<{ status: string; pending: number }>();
    if (row?.status !== "active") throw new WorkspaceUnavailable();
    this.workspaceCheckedAt = Date.now();
    return { httpPending: !!row.pending };
  }

  /** Applies the Worker's HTTP saves to a document being loaded; true if there were any. */
  private async mergeHttpSaves(doc: Y.Doc, pageId: string): Promise<boolean> {
    const rows = await this.env.DB.prepare(
      "SELECT seq, bytes FROM page_http_updates WHERE page_id = ? ORDER BY seq",
    )
      .bind(pageId)
      .all<{ seq: number; bytes: ArrayBuffer }>();
    let max = 0;
    Y.transact(doc, () => {
      for (const row of rows.results ?? []) {
        try {
          Y.applyUpdate(doc, new Uint8Array(row.bytes));
        } catch (e) {
          console.error("HTTP save could not be applied", pageId, row.seq, e);
        }
        max = Math.max(max, row.seq);
      }
    });
    if (!max) return false;
    this.httpMergedSeq = Math.max(this.httpMergedSeq, max);
    // What D1 holds was written by the Worker: compare against nothing.
    this.indexedTextHash = null;
    this.blockIndexHash = null;
    this.remindersHash = null;
    return true;
  }

  private async membershipStillActive(ws: WebSocket, attachment: Attachment): Promise<boolean> {
    if (Date.now() - (attachment.memberCheckedAt ?? 0) < MEMBERSHIP_RECHECK_MS) return true;
    if (!this.pageId || attachment.userId === "anonymous") return false;
    const row = await this.env.DB.prepare(
      "SELECT m.status AS status, p.archived AS archived FROM pages p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = ? WHERE p.id = ?",
    )
      .bind(attachment.userId, this.pageId)
      .first<{ status: string; archived: number }>();
    if (row?.status !== "active") return false;
    // Catches pages trashed along with a parent, which get no direct signal.
    const archived = row.archived === 1;
    if (archived !== this.archived) {
      this.archived = archived;
      await this.ctx.storage.put("archived", archived);
    }
    ws.serializeAttachment({ ...attachment, memberCheckedAt: Date.now() } satisfies Attachment);
    return true;
  }

  private refuseWrites(): void {
    this.workspaceCheckedAt = 0;
    this.refusedUntil = Date.now() + REFUSAL_BACKOFF_MS;
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(1008, "This workspace is unavailable");
      } catch {}
    }
  }

  private async loadDoc(pageId: string): Promise<Y.Doc> {
    const { httpPending } = await this.checkWorkspace(pageId);
    if (this.pageId !== pageId) {
      this.pageId = pageId;
      await this.ctx.storage.put("pageId", pageId);
    }
    const { blocksToYDoc, fileIdsInUpdate, repairYDoc } = await import("./yjs-blocks");
    const parts = this.ctx.storage.sql.exec("SELECT bytes FROM base ORDER BY part").toArray();
    const rows = this.ctx.storage.sql.exec("SELECT bytes FROM updates ORDER BY seq").toArray();
    const doc = new Y.Doc();
    let rewrite = false;
    if (parts.length || rows.length) {
      let bytes = 0;
      Y.transact(doc, () => {
        if (parts.length) Y.applyUpdate(doc, joinParts(parts));
        for (const row of rows) {
          const buffer = row.bytes as ArrayBuffer;
          bytes += buffer.byteLength;
          Y.applyUpdate(doc, new Uint8Array(buffer));
        }
      });
      this.updatesSinceCompact = rows.length;
      this.bytesSinceCompact = bytes;
    }
    if ((!parts.length && !rows.length) || !this.seeded) {
      await this.mergeFromD1(doc, pageId);
      rewrite = true;
    }
    const mergedHttp = httpPending && (await this.mergeHttpSaves(doc, pageId));
    if (mergedHttp) rewrite = true;
    if (repairYDoc(doc)) rewrite = true;
    if (!doc.getXmlFragment("document").length) {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(blocksToYDoc([])));
      rewrite = true;
    }
    let durable = true;
    if (rewrite)
      try {
        this.writeBase(doc);
      } catch (e) {
        durable = false;
        console.error("page document base could not be persisted", e);
      }
    if (!this.seeded && durable) {
      this.seeded = true;
      await this.ctx.storage.put("seeded", true);
    }

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      const socket = isSocket(origin) ? origin : null;
      const userId = socket
        ? ((socket.deserializeAttachment() as Attachment | null)?.userId ?? null)
        : origin instanceof HttpOrigin
          ? origin.userId
          : null;
      if (socket) {
        this.lastEditor = userId;
        this.hadEditors = true;
      } else if (userId) this.lastEditor = userId;
      this.broadcastUpdate(update, socket);
      this.persistUpdate(update, userId);
      if (userId && update.byteLength >= MIN_CLAIM_BYTES)
        this.claimFiles(userId, () => fileIdsInUpdate(update));
    });
    this.doc = doc;
    if (mergedHttp) {
      // D1's yjs_state predates those saves: the next snapshot brings it up to date and
      // deletes the rows it now holds.
      this.markDirty();
      this.dirtySince ||= Date.now();
      this.lastEditAt = Date.now();
      this.scheduleSnapshot();
    }
    return doc;
  }

  private ensureAwareness(): awarenessProtocol.Awareness {
    if (this.awareness) return this.awareness;
    const awareness = new awarenessProtocol.Awareness(new Y.Doc());
    clearInterval(awareness._checkInterval);
    awareness.setLocalState(null);
    awareness.on("update", this.onAwarenessUpdate);
    this.awareness = awareness;
    return awareness;
  }

  /**
   * Drop the in-memory document once nobody is connected and everything is durable.
   * Without this the object sits on a fully materialised Y.Doc until the runtime
   * evicts it, which is pure GB-s for state we can rebuild from one compacted blob.
   */
  private releaseDoc(): void {
    if (this.dirty || this.held.length || this.loading || this.ctx.getWebSockets().length > 0)
      return;
    // A collaborating HTTP client syncs every few seconds; keep what it would reload.
    if (this.liveHttpClients(Date.now()) > 0) return;
    if (this.awareness) {
      this.awareness.off("update", this.onAwarenessUpdate);
      this.awareness.destroy();
      this.awareness = null;
    }
    if (this.doc) {
      this.doc.destroy();
      this.doc = null;
    }
    this.updatesSinceCompact = 0;
    this.bytesSinceCompact = 0;
    this.lastEditor = null;
  }

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (!this.awareness) return;
    const changed = [...added, ...updated, ...removed];
    if (isSocket(origin)) {
      const attachment = (origin.deserializeAttachment() as Attachment | null) ?? null;
      if (attachment) {
        const before = attachment.clients ?? [];
        const owned = new Set(before);
        for (const id of [...added, ...updated]) owned.add(id);
        for (const id of removed) owned.delete(id);
        if (owned.size !== before.length || before.some((id) => !owned.has(id)))
          origin.serializeAttachment({ ...attachment, clients: [...owned] } satisfies Attachment);
      }
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
    );
    this.broadcast(encoding.toUint8Array(encoder), isSocket(origin) ? origin : null);
  };

  private async readDocumentRow(pageId: string): Promise<DocumentRow | null> {
    return this.env.DB.prepare(
      "SELECT yjs_state, snapshot_json FROM page_documents WHERE page_id = ?",
    )
      .bind(pageId)
      .first<DocumentRow>();
  }

  private parseSnapshot(row: DocumentRow | null): unknown[] {
    if (!row?.snapshot_json) return [];
    const blocks = JSON.parse(row.snapshot_json);
    return Array.isArray(blocks) ? blocks : [];
  }

  private async mergeFromD1(doc: Y.Doc, pageId: string): Promise<void> {
    const row = await this.readDocumentRow(pageId);
    if (row?.yjs_state) {
      const state = new Uint8Array(row.yjs_state);
      try {
        Y.decodeUpdate(state);
        Y.applyUpdate(doc, state);
      } catch (e) {
        console.error("stored yjs_state is unreadable, falling back to the snapshot", e);
      }
    }
    const { blocksToYDoc, isBlankDocument, normaliseSnapshot, yDocToBlocks } = await import(
      "./yjs-blocks"
    );
    if (!isBlankDocument(yDocToBlocks(doc))) return;
    const blocks = normaliseSnapshot(this.parseSnapshot(row));
    if (isBlankDocument(blocks)) return;
    const seeded = blocksToYDoc(blocks);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(seeded));
    seeded.destroy();
  }

  private writeBase(doc: Y.Doc, state = Y.encodeStateAsUpdate(doc)): void {
    this.trace("compact", { bytes: state.byteLength });
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM updates");
      this.ctx.storage.sql.exec("DELETE FROM base");
      for (let part = 0; part * MAX_ROW_BYTES < state.byteLength; part++)
        this.ctx.storage.sql.exec(
          "INSERT INTO base (part, bytes) VALUES (?, ?)",
          part,
          state.slice(part * MAX_ROW_BYTES, (part + 1) * MAX_ROW_BYTES).buffer,
        );
    });
    this.updatesSinceCompact = 0;
    this.bytesSinceCompact = 0;
    // The base is the whole document, held updates included.
    this.dropHeld();
  }

  private persistUpdate(update: Uint8Array, userId: string | null): void {
    this.markDirty();
    this.lastEditAt = Date.now();
    this.dirtySince ||= this.lastEditAt;
    this.scheduleSnapshot();
    // A row names one editor (it feeds last_edited_by after an eviction).
    if (this.held.length && userId !== this.heldUser) this.flushHeld();
    this.held.push(update);
    this.heldBytes += update.byteLength;
    this.heldUser = userId;
    if (
      this.heldBytes >= PERSIST_COALESCE_BYTES ||
      (!this.heldTimer && this.lastEditAt - this.loggedAt >= PERSIST_COALESCE_MS)
    ) {
      this.flushHeld();
      return;
    }
    this.heldTimer ??= setTimeout(() => this.flushHeld(), PERSIST_COALESCE_MS);
  }

  private dropHeld(): void {
    if (this.heldTimer) clearTimeout(this.heldTimer);
    this.heldTimer = null;
    this.held = [];
    this.heldBytes = 0;
    this.heldUser = null;
  }

  /** Writes the held updates to the log as one row, compacting once the log has grown. */
  private flushHeld(): void {
    if (!this.held.length) {
      this.dropHeld();
      return;
    }
    const update = this.held.length === 1 ? this.held[0]! : Y.mergeUpdates(this.held);
    const userId = this.heldUser;
    this.dropHeld();
    this.loggedAt = Date.now();
    try {
      if (update.byteLength <= MAX_ROW_BYTES) {
        // The seq is given rather than left to AUTOINCREMENT. Compaction empties the log, so
        // max + 1 starts low again and stays under the table's high-water mark, and SQLite then
        // skips its sqlite_sequence update: a second billed row on every insert.
        this.ctx.storage.sql.exec(
          "INSERT INTO updates (seq, bytes, ts, user_id) VALUES ((SELECT COALESCE(MAX(seq), 0) + 1 FROM updates), ?, ?, ?)",
          update.byteOffset === 0 && update.byteLength === update.buffer.byteLength
            ? (update.buffer as ArrayBuffer)
            : (update.slice().buffer as ArrayBuffer),
          new Date().toISOString(),
          userId,
        );
        this.updatesSinceCompact++;
        this.bytesSinceCompact += update.byteLength;
        if (this.updatesSinceCompact < COMPACT_EVERY && this.bytesSinceCompact < COMPACT_BYTES)
          return;
      }
      this.compact();
    } catch (e) {
      this.updatesSinceCompact = COMPACT_EVERY;
      console.error("page document update could not be persisted", e);
    }
  }

  private claimFiles(userId: string, fileIds: () => string[]): void {
    try {
      for (const fileId of fileIds())
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO file_claims (file_id, user_id) VALUES (?, ?)",
          fileId,
          userId,
        );
    } catch (e) {
      console.error("page document could not record file claims", e);
    }
  }

  private async sendFileClaims(pageId: string, claimed: Record<string, SqlStorageValue>[]) {
    if (!claimed.length) return;
    const byUser = new Map<string, string[]>();
    for (const row of claimed)
      byUser.set(row.user_id as string, [
        ...(byUser.get(row.user_id as string) ?? []),
        row.file_id as string,
      ]);
    for (const [userId, fileIds] of byUser)
      for (let i = 0; i < fileIds.length; i += CLAIMS_PER_JOB)
        await this.env.JOBS.send({
          type: "sync_file_refs",
          pageId,
          claims: [{ userId, fileIds: fileIds.slice(i, i + CLAIMS_PER_JOB) }],
        });
    this.ctx.storage.sql.exec("DELETE FROM file_claims WHERE seq <= ?", claimed.at(-1)!.seq);
  }

  /**
   * One pending snapshot alarm at a time. The previous code re-armed the alarm on
   * every keystroke, turning a typing burst into a storage write per character.
   */
  private scheduleSnapshot(): void {
    const now = Date.now();
    if (this.alarmAt > now && this.alarmAt <= now + SNAPSHOT_DEBOUNCE_MS * 2) return;
    this.alarmAt = now + SNAPSHOT_DEBOUNCE_MS;
    void this.ctx.storage.setAlarm(this.alarmAt);
  }

  private markDirty(): void {
    if (this.dirty) return;
    this.dirty = true;
    void this.ctx.storage.put("dirty", true);
  }

  private compact(): void {
    if (this.doc) this.writeBase(this.doc);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith("/replace")) {
      const body = (await request.json()) as {
        pageId: string;
        blocks: any[];
        actorId?: string | null;
      };
      try {
        await this.replaceDocument(body.pageId, body.blocks, body.actorId ?? null);
      } catch (e) {
        if (e instanceof WorkspaceUnavailable) return new Response("Not found", { status: 404 });
        throw e;
      }
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/ops")) {
      // Block edits from Easel Agent, applied to the live document so they merge with typing.
      const body = (await request.json()) as {
        pageId: string;
        ops: import("../ai/agent/doc-ops").BlockOp[];
        actorId?: string | null;
        presence?: AgentPresence | null;
      };
      try {
        return Response.json(
          await this.applyOps(body.pageId, body.ops, body.actorId ?? null, body.presence ?? null),
        );
      } catch (e) {
        if (e instanceof WorkspaceUnavailable) return new Response("Not found", { status: 404 });
        throw e;
      }
    }
    if (url.pathname.endsWith("/agent-presence")) {
      // Takes an agent's cursor off the page, and saves what it wrote while watched (the
      // edit's caller reads the page from D1 next). Never loads the document.
      const body = (await request.json()) as { id: string };
      this.clearAgentPresence(body.id);
      if (this.agentEdited.delete(body.id) && this.dirty) {
        await this.writeSnapshot(false);
        this.releaseDoc();
      }
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/broadcast")) {
      // Deliberately does not touch the document: a bookmark-ready ping should not
      // rehydrate a hibernated page.
      const body = (await request.json()) as { event: string; payload?: unknown };
      this.broadcastCustom(body.event, body.payload);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/room-publish")) {
      // Server-authored only: the Worker calls this after a write has committed. With
      // nobody connected there is nothing to deliver and nothing to remember.
      const body = (await request.json()) as { deltas: Record<string, unknown>[] };
      const roomId = new URL(request.url).searchParams.get("room");
      if (!this.ctx.getWebSockets().length) {
        // The row said occupied but nobody is here (a crash or eviction skipped the leave).
        if (roomId) await this.setOccupied(roomId, false);
        return Response.json({ ok: true, delivered: 0 });
      }
      for (const delta of body.deltas ?? []) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_ROOM_DATA);
        encoding.writeVarString(
          encoder,
          JSON.stringify({ e: this.roomEpoch, s: ++this.roomSeq, d: delta }),
        );
        this.broadcastRaw(encoding.toUint8Array(encoder));
      }
      return Response.json({ ok: true, delivered: this.ctx.getWebSockets().length });
    }
    if (url.pathname.endsWith("/room")) return await this.acceptRoomSocket(request, url);
    if (url.pathname.endsWith("/http-sync")) return await this.httpSync(request, url);
    if (url.pathname.endsWith("/snapshot")) {
      const pageId = url.searchParams.get("pageId") ?? this.pageId;
      try {
        if (pageId) await this.ensureDoc(pageId);
      } catch (e) {
        if (e instanceof WorkspaceUnavailable) return new Response("Not found", { status: 404 });
        console.error("page document failed to load", e);
        return new Response("Document unavailable", { status: 503 });
      }
      await this.writeSnapshot(true);
      this.releaseDoc();
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/discard-check")) {
      const body = (await request.json()) as { pageId?: string; creatorId?: string };
      if (!body.pageId || !body.creatorId)
        return Response.json({ ok: false, reason: "bad-request" }, { status: 400 });
      try {
        return Response.json(await this.discardCheck(body.pageId, body.creatorId));
      } catch (e) {
        if (e instanceof WorkspaceUnavailable)
          return Response.json({ ok: false, reason: "unavailable" }, { status: 404 });
        console.error("discard check failed", e);
        return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
      }
    }
    if (url.pathname.endsWith("/archived")) {
      const body = (await request.json()) as { archived: boolean };
      const changed = body.archived !== this.archived;
      this.archived = body.archived;
      await this.ctx.storage.put("archived", body.archived);
      if (changed)
        for (const socket of this.ctx.getWebSockets()) {
          if ((socket.deserializeAttachment() as Attachment | null)?.room) continue;
          try {
            // Open editors lock before anyone types; on restore they reconnect with their role.
            if (body.archived) this.sendDenied(socket, TRASHED_REASON);
            else socket.close(1012, "Page restored");
          } catch {}
        }
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/lock")) {
      const body = (await request.json()) as { locked: boolean };
      this.locked = body.locked;
      await this.ctx.storage.put("locked", body.locked);
      this.broadcastCustom("lock_changed", { locked: body.locked });
      return Response.json({ ok: true });
    }

    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });

    const pageId = url.searchParams.get("pageId") ?? "";
    const userId = request.headers.get("x-easel-user") ?? "anonymous";
    const role = request.headers.get("x-easel-role") ?? "view";
    const name = decodeURIComponent(request.headers.get("x-easel-name") ?? "Anonymous");
    const color = request.headers.get("x-easel-color") ?? "#2383e2";
    if (!pageId) return new Response("Missing pageId", { status: 400 });

    // Occupancy is written alongside the load (not after it), so an HTTP client saving through
    // the Worker, which only does so while the page is unoccupied, stops as this socket syncs.
    // Anything that slips through the gap is handed over by that client's first object sync.
    const first = !this.ctx.getWebSockets().length;
    const occupying = first ? this.setOccupied(`page:${pageId}`, true, false) : null;
    let doc: Y.Doc;
    try {
      doc = await this.ensureDoc(pageId);
      await occupying;
    } catch (e) {
      await occupying;
      if (first && !this.ctx.getWebSockets().length)
        await this.setOccupied(`page:${pageId}`, false, false);
      if (e instanceof WorkspaceUnavailable) return new Response("Not found", { status: 404 });
      console.error("page document failed to load", e);
      return new Response("Document unavailable", { status: 503 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      userId,
      role,
      name,
      color,
      clients: [],
      memberCheckedAt: Date.now(),
    } satisfies Attachment);

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, doc);
    server.send(encoding.toUint8Array(encoder));

    const states = this.awareness?.getStates() ?? new Map();
    if (states.size) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness!, [...states.keys()]),
      );
      server.send(encoding.toUint8Array(awarenessEncoder));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    if (typeof message === "string") {
      // "ping" is handled by the auto-responder and never reaches here.
      return;
    }
    const attachment = ws.deserializeAttachment() as Attachment | null;
    const decoder = decoding.createDecoder(new Uint8Array(message));
    const messageType = decoding.readVarUint(decoder);
    this.trace("message", { type: messageType, bytes: message.byteLength });

    if (attachment?.room) {
      await this.roomMessage(ws, attachment, attachment.room, messageType, decoder, message);
      return;
    }

    if (messageType === MESSAGE_AWARENESS) {
      if (!this.pageId) return;
      if (attachment && !(await this.membershipStillActive(ws, attachment))) {
        ws.close(4403, "Your access to this page has ended");
        return;
      }
      awarenessProtocol.applyAwarenessUpdate(
        this.ensureAwareness(),
        decoding.readVarUint8Array(decoder),
        ws,
      );
      return;
    }

    let doc: Y.Doc | null;
    try {
      doc = this.doc ?? (this.pageId ? await this.ensureDoc(this.pageId) : null);
    } catch (e) {
      if (e instanceof WorkspaceUnavailable) {
        ws.close(1008, "This workspace is unavailable");
        return;
      }
      throw e;
    }
    if (!doc) return;
    if (attachment && !(await this.membershipStillActive(ws, attachment))) {
      ws.close(4403, "Your access to this page has ended");
      return;
    }

    const readOnly =
      !attachment || !["edit", "full"].includes(attachment.role) || this.locked || this.archived;

    switch (messageType) {
      case MESSAGE_SYNC: {
        const syncType = decoding.peekVarUint(decoder);
        if (
          syncType !== syncProtocol.messageYjsSyncStep1 &&
          syncType !== syncProtocol.messageYjsSyncStep2 &&
          syncType !== syncProtocol.messageYjsUpdate
        )
          return;
        if (readOnly && syncType !== syncProtocol.messageYjsSyncStep1) {
          if (syncType === syncProtocol.messageYjsUpdate)
            this.sendDenied(
              ws,
              this.archived
                ? TRASHED_REASON
                : this.locked
                  ? "This page is locked"
                  : "You have view-only access",
            );
          return;
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, doc, ws);
        if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
        break;
      }
      case MESSAGE_CUSTOM: {
        const event = decoding.readVarString(decoder);
        if (CLIENT_EVENTS.has(event)) this.broadcastCustom(event, undefined, ws);
        break;
      }
      default:
        break;
    }
  }

  /**
   * A shared room (`db:<id>`, `base:<id>`) is this same object class used as a pure relay:
   * Yjs awareness (who is here, where their pointer and selection are) and small ephemeral
   * events are passed between sockets. No document is loaded or stored, there is no timer
   * or alarm, and the object hibernates between messages. The Worker has already checked
   * the caller's access to the room before forwarding the upgrade.
   */
  private async acceptRoomSocket(request: Request, url: URL): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id") ?? "";
    if ((kind !== "db" && kind !== "base") || !id) return new Response("Bad room", { status: 400 });
    // Occupancy is recorded before the socket is handed back, so a writer that checks it
    // after the client has connected always sees the room as occupied.
    const roomId = `${kind}:${id}`;
    if (!this.ctx.getWebSockets().length) await this.setOccupied(roomId, true);
    else if (Date.now() - this.occupiedAt > OCCUPANCY_REASSERT_MS)
      await this.setOccupied(roomId, true);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      userId: request.headers.get("x-easel-user") ?? "anonymous",
      role: request.headers.get("x-easel-role") ?? "view",
      name: decodeURIComponent(request.headers.get("x-easel-name") ?? "Anonymous"),
      color: request.headers.get("x-easel-color") ?? "#2383e2",
      clients: [],
      memberCheckedAt: Date.now(),
      room: { kind, id },
    } satisfies Attachment);
    const states = this.awareness?.getStates();
    if (states?.size) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness!, [...states.keys()]),
      );
      server.send(encoding.toUint8Array(encoder));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Occupancy lives in D1 so a writer can learn whether anyone is in a room without waking
   * this object. Written on the first join and the last leave, and re-asserted at most every
   * OCCUPANCY_REASSERT_MS while sockets are present (which heals a lost row).
   */
  private async setOccupied(roomId: string, occupied: boolean, persist = true): Promise<void> {
    try {
      if (occupied) {
        await this.env.DB.prepare(
          "INSERT OR REPLACE INTO room_occupancy (room_id, since) VALUES (?, ?)",
        )
          .bind(roomId, new Date().toISOString())
          .run();
        this.occupiedAt = Date.now();
      } else {
        await this.env.DB.prepare("DELETE FROM room_occupancy WHERE room_id = ?")
          .bind(roomId)
          .run();
        this.occupiedAt = 0;
      }
      // A page's row is written on first join and deleted on last leave only, so it needs no
      // re-assert clock, and keeping one would cost a storage row per session.
      if (persist) await this.ctx.storage.put("occupiedAt", this.occupiedAt);
    } catch (e) {
      console.error("room occupancy could not be recorded", e);
    }
  }

  private async roomMembershipActive(
    ws: WebSocket,
    attachment: Attachment,
    room: NonNullable<Attachment["room"]>,
  ): Promise<boolean> {
    if (Date.now() - (attachment.memberCheckedAt ?? 0) < MEMBERSHIP_RECHECK_MS) return true;
    // Both room kinds are pages (a base's id is its page id).
    const sql =
      "SELECT m.status AS status FROM pages p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = ? WHERE p.id = ?";
    const row = await this.env.DB.prepare(sql)
      .bind(attachment.userId, room.id)
      .first<{ status: string }>();
    if (row?.status !== "active") return false;
    ws.serializeAttachment({ ...attachment, memberCheckedAt: Date.now() } satisfies Attachment);
    return true;
  }

  private async roomMessage(
    ws: WebSocket,
    attachment: Attachment,
    room: NonNullable<Attachment["room"]>,
    messageType: number,
    decoder: decoding.Decoder,
    raw: ArrayBuffer,
  ): Promise<void> {
    if (messageType !== MESSAGE_AWARENESS && messageType !== MESSAGE_CUSTOM) return;
    if (raw.byteLength > ROOM_MAX_AWARENESS_BYTES) return;
    if (!(await this.roomMembershipActive(ws, attachment, room))) {
      ws.close(4403, "Your access to this room has ended");
      return;
    }
    if (Date.now() - this.occupiedAt > OCCUPANCY_REASSERT_MS)
      await this.setOccupied(`${room.kind}:${room.id}`, true);
    if (messageType === MESSAGE_AWARENESS) {
      const awareness = this.ensureAwareness();
      awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), ws);
      // onAwarenessUpdate has just recorded which client ids this socket owns; remember their
      // clocks too, because after hibernation the removal has to outrank the last state.
      const owned = (ws.deserializeAttachment() as Attachment | null) ?? attachment;
      const clocks: Record<number, number> = {};
      for (const id of owned.clients ?? []) clocks[id] = awareness.meta.get(id)?.clock ?? 0;
      ws.serializeAttachment({ ...owned, clocks } satisfies Attachment);
      return;
    }
    // Events are relayed byte for byte to everyone else. Viewing is enough to send one:
    // they only ask peers to reload what they may already read.
    if (raw.byteLength > ROOM_MAX_EVENT_BYTES) return;
    this.broadcastRaw(new Uint8Array(raw), ws);
  }

  private liveHttpClients(now: number, except?: number): number {
    let count = 0;
    for (const [id, client] of this.httpClients)
      if (id !== except && now - client.seen < HTTP_CLIENT_TTL_MS) count++;
    return count;
  }

  /** No timer does this (it would keep the object awake): it happens on the next request. */
  private pruneHttpClients(now: number): void {
    const gone: number[] = [];
    for (const [id, client] of this.httpClients)
      if (now - client.seen >= HTTP_CLIENT_TTL_MS) gone.push(id);
    for (const id of gone) this.httpClients.delete(id);
    if (!this.httpClients.size) this.eventLog = [];
    this.dropHttpAwareness(gone);
  }

  private dropHttpAwareness(ids: number[]): void {
    const awareness = this.awareness;
    if (!awareness) return;
    const held = ids.filter((id) => awareness.states.has(id));
    if (held.length) awarenessProtocol.removeAwarenessStates(awareness, held, "http");
  }

  /**
   * One round of the HTTP fallback (src/editor/collab/http-sync.ts), forwarded by the Worker
   * once someone else is on the page or the client asks to collaborate: the client's update
   * goes through the same path as a socket's (applied, relayed, logged), its cursor is relayed
   * as awareness, and it gets back what it lacks plus everyone's cursors. Nothing here arms a
   * timer: a client that stops syncing is dropped on the next request.
   */
  private async httpSync(request: Request, url: URL): Promise<Response> {
    const pageId = url.searchParams.get("pageId") ?? "";
    if (!pageId) return new Response("Missing pageId", { status: 400 });
    const req = decodeSyncRequest(new Uint8Array(await request.arrayBuffer()));
    if (!req) return new Response("Bad request", { status: 400 });
    const userId = request.headers.get("x-easel-user") ?? "anonymous";
    const role = request.headers.get("x-easel-role") ?? "view";
    const now = Date.now();
    this.pruneHttpClients(now);

    let doc: Y.Doc;
    try {
      doc = await this.ensureDoc(pageId);
    } catch (e) {
      if (e instanceof WorkspaceUnavailable) return new Response("Gone", { status: 410 });
      console.error("page document failed to load", e);
      return new Response("Document unavailable", { status: 503 });
    }

    const collaborating = (req.flags & REQ_DO) !== 0;
    const leaving = (req.flags & REQ_LEAVE) !== 0;
    const readOnly = !["edit", "full"].includes(role) || this.locked || this.archived;
    let dropped = false;
    if (req.update.byteLength > 2) {
      if (readOnly) dropped = true;
      else
        try {
          Y.applyUpdate(doc, req.update, new HttpOrigin(userId));
        } catch {
          return new Response("Bad update", { status: 400 });
        }
    }

    if (leaving) {
      this.httpClients.delete(req.clientId);
      this.dropHttpAwareness([req.clientId]);
    } else if (collaborating) {
      this.httpClients.set(req.clientId, { userId, seen: now });
      // A client speaks for its own cursor only.
      const ids = req.awareness.byteLength ? awarenessClientIds(req.awareness) : null;
      if (
        ids?.length &&
        ids.every((id) => id === req.clientId) &&
        req.awareness.byteLength <= ROOM_MAX_AWARENESS_BYTES
      )
        awarenessProtocol.applyAwarenessUpdate(this.ensureAwareness(), req.awareness, "http");
    }

    let diff: Uint8Array;
    try {
      diff = Y.encodeStateAsUpdate(doc, req.stateVector);
    } catch {
      diff = Y.encodeStateAsUpdate(doc);
    }
    const stateVector = Y.encodeStateVector(doc);
    const others = [...(this.awareness?.getStates().keys() ?? [])].filter(
      (id) => id !== req.clientId,
    );
    const awareness =
      collaborating && others.length && this.awareness
        ? awarenessProtocol.encodeAwarenessUpdate(this.awareness, others)
        : new Uint8Array(0);

    const sockets = this.ctx.getWebSockets().length;
    // The Worker saw an occupancy row but nobody is here: an eviction skipped the last close.
    if (!sockets && request.headers.get("x-easel-ws") === "1")
      await this.setOccupied(`page:${pageId}`, false, false);
    const peers = Math.max(
      sockets + this.liveHttpClients(now, req.clientId),
      Number(request.headers.get("x-easel-others-http") ?? 0) || 0,
    );

    let events: HttpSyncEvent[] = [];
    if (req.eventEpoch === this.eventEpoch)
      events = this.eventLog
        .filter((e) => e.seq > req.eventSeq)
        .map(({ event, payload }) => ({ event, payload }));

    // The Worker could not answer on its own because D1 had no Yjs state for this page yet.
    if (url.searchParams.get("seed") === "1") await this.writeSnapshot(true);

    const body = encodeSyncResponse({
      flags: RES_VIA_DO | (dropped ? RES_READONLY : 0) | (this.locked ? RES_LOCKED : 0),
      peers: leaving ? 0 : peers,
      reason: dropped
        ? this.archived
          ? TRASHED_REASON
          : this.locked
            ? "This page is locked"
            : "You have view-only access"
        : "",
      diff,
      stateVector,
      awareness,
      eventEpoch: this.eventEpoch,
      eventSeq: this.eventSeq,
      events,
    });
    if (!collaborating || leaving) this.releaseDoc();
    return new Response(body as Uint8Array<ArrayBuffer>, {
      headers: { "content-type": "application/octet-stream" },
    });
  }

  private sendDenied(ws: WebSocket, reason: string): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AUTH);
    encoding.writeVarUint(encoder, 0);
    encoding.writeVarString(encoder, reason);
    ws.send(encoding.toUint8Array(encoder));
  }

  private broadcastRaw(data: Uint8Array, exclude?: WebSocket | null): void {
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      try {
        socket.send(data);
      } catch {
        try {
          socket.close(1011, "send failed");
        } catch {}
      }
    }
  }

  private broadcast(data: Uint8Array, exclude?: WebSocket | null): void {
    this.broadcastRaw(data, exclude);
  }

  private broadcastUpdate(update: Uint8Array, exclude: WebSocket | null): void {
    if (!this.ctx.getWebSockets().length) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.broadcastRaw(encoding.toUint8Array(encoder), exclude);
  }

  broadcastCustom(event: string, payload?: unknown, exclude?: WebSocket | null): void {
    // HTTP clients collect these with their next sync.
    if (this.httpClients.size) {
      this.eventLog.push({ seq: ++this.eventSeq, event, payload: payload ?? null });
      if (this.eventLog.length > HTTP_EVENT_LOG) this.eventLog.shift();
    }
    if (!this.ctx.getWebSockets().length) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_CUSTOM);
    encoding.writeVarString(encoder, event);
    encoding.writeVarString(encoder, JSON.stringify(payload ?? null));
    this.broadcastRaw(encoding.toUint8Array(encoder), exclude);
  }

  /**
   * After hibernation the object has forgotten who was in the room, but the closing socket's
   * attachment still names its client ids and clocks: tell the others they are gone.
   */
  private announceRoomLeave(ws: WebSocket): void {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    const ids = attachment?.clients ?? [];
    if (!attachment?.room || !ids.length) return;
    const inner = encoding.createEncoder();
    encoding.writeVarUint(inner, ids.length);
    for (const id of ids) {
      encoding.writeVarUint(inner, id);
      encoding.writeVarUint(inner, (attachment.clocks?.[id] ?? 0) + 1);
      encoding.writeVarString(inner, "null");
    }
    const outer = encoding.createEncoder();
    encoding.writeVarUint(outer, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(outer, encoding.toUint8Array(inner));
    this.broadcastRaw(encoding.toUint8Array(outer), ws);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    if (!this.awareness) this.announceRoomLeave(ws);
    const leaving = (ws.deserializeAttachment() as Attachment | null)?.room;
    const lastOut = !this.ctx.getWebSockets().some((socket) => socket !== ws);
    if (leaving && lastOut) await this.setOccupied(`${leaving.kind}:${leaving.id}`, false);
    else if (!leaving && lastOut && this.pageId)
      await this.setOccupied(`page:${this.pageId}`, false, false);
    if (this.awareness) {
      const live = new Set<number>();
      for (const socket of this.ctx.getWebSockets()) {
        if (socket === ws) continue;
        const attachment = socket.deserializeAttachment() as Attachment | null;
        for (const id of attachment?.clients ?? []) live.add(id);
      }
      const stale = [...this.awareness.getStates().keys()].filter((id) => !live.has(id));
      if (stale.length) awarenessProtocol.removeAwarenessStates(this.awareness, stale, ws);
    }
    if (this.ctx.getWebSockets().length <= 1) {
      if (this.hadEditors) {
        this.hadEditors = false;
        await this.writeSnapshot(false);
        // A snapshot that was skipped (or refused) leaves the held updates to the log.
        this.flushHeld();
        // The snapshot alarm armed by the last edits now has nothing to do; left in place
        // it would wake the object again just to find it clean.
        if (!this.dirty && this.alarmAt) {
          this.alarmAt = 0;
          await this.ctx.storage.deleteAlarm();
        }
      }
      this.releaseDoc();
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  override async alarm(): Promise<void> {
    this.trace("alarm", { dirty: this.dirty, loaded: !!this.doc });
    this.alarmAt = 0;
    if (!this.dirty) {
      this.releaseDoc();
      return;
    }
    // The alarm is armed once per burst rather than per keystroke, so it can fire while
    // edits are still arriving; push it back to 2s after the latest one, up to the cap.
    const due = Math.min(
      this.lastEditAt + SNAPSHOT_DEBOUNCE_MS,
      this.dirtySince + SNAPSHOT_MAX_WAIT_MS,
    );
    if (this.doc && due > Date.now()) {
      this.alarmAt = due;
      await this.ctx.storage.setAlarm(due);
      return;
    }
    try {
      if (!this.doc && this.pageId) await this.ensureDoc(this.pageId);
    } catch (e) {
      if (e instanceof WorkspaceUnavailable) return;
      throw e;
    }
    await this.writeSnapshot(false);
    this.flushHeld();
    this.releaseDoc();
  }

  async replaceDocument(
    pageId: string,
    blocks: any[],
    actorId: string | null = null,
  ): Promise<void> {
    const { blocksToYDoc } = await import("./yjs-blocks");
    const fresh = blocksToYDoc(blocks ?? []);
    const doc = await this.ensureDoc(pageId);
    this.lastEditor = actorId;
    doc.transact(() => {
      const fragment = doc.getXmlFragment("document");
      fragment.delete(0, fragment.length);
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(fresh));
    });
    fresh.destroy();
    this.compact();
    this.indexedTextHash = null;
    this.blockIndexHash = null;
    this.remindersHash = null;
    await this.writeSnapshot(true);
    this.broadcastCustom("document_replaced", { pageId });
    this.releaseDoc();
  }

  /**
   * Applies block edits through the same update path as a person's typing (persisted, sent to
   * every open editor), then writes the snapshot at once so a follow-up read sees the change.
   * One snapshot write per agent edit call; the agent edits rarely enough for that to be cheap.
   */
  async applyOps(
    pageId: string,
    ops: import("../ai/agent/doc-ops").BlockOp[],
    actorId: string | null,
    presence: AgentPresence | null = null,
  ): Promise<import("../ai/agent/doc-ops").BlockOpsResult & { watching: boolean }> {
    const [{ blocksToYDoc }, { applyBlockOps }] = await Promise.all([
      import("./yjs-blocks"),
      import("../ai/agent/doc-ops"),
    ]);
    const doc = await this.ensureDoc(pageId);
    this.lastEditor = actorId;
    let result: import("../ai/agent/doc-ops").BlockOpsResult = { applied: 0, missing: [] };
    doc.transact(() => {
      result = applyBlockOps(doc, ops ?? [], (blocks) => blocksToYDoc(blocks));
    }, "agent");
    const watching = this.ctx.getWebSockets().length > 0;
    // The agent shows up like a teammate: a cursor where it is writing, only while someone
    // is here to see it.
    if (watching && presence && result.cursor) this.setAgentPresence(presence, result.cursor);
    if (result.applied) {
      // Watched, the agent writes in paced steps and then takes its cursor off the page
      // (`writeLive`); the snapshot is written once then, not after every step. The snapshot
      // alarm covers a cursor that is never taken off.
      if (watching && presence) this.agentEdited.add(presence.id);
      else await this.writeSnapshot(true);
    }
    this.releaseDoc();
    return { ...result, watching };
  }

  /** Synthetic awareness clients, one per agent run writing here. Memory only. */
  private agentPresence = new Map<string, awarenessProtocol.Awareness>();
  /** Agent cursors whose paced edits are not in a snapshot yet (see `applyOps`). */
  private agentEdited = new Set<string>();

  private setAgentPresence(presence: AgentPresence, cursor: { anchor: unknown; head: unknown }) {
    let local = this.agentPresence.get(presence.id);
    if (!local) {
      local = new awarenessProtocol.Awareness(new Y.Doc());
      clearInterval(local._checkInterval);
      this.agentPresence.set(presence.id, local);
    }
    local.setLocalState({
      user: {
        id: presence.id,
        name: presence.name,
        color: presence.color,
        ai: true,
        ...(presence.agentId ? { agentId: presence.agentId } : {}),
      },
      cursor,
    });
    this.relayAgentPresence(local);
  }

  private clearAgentPresence(id: string) {
    const local = this.agentPresence.get(id);
    if (!local) return;
    this.agentPresence.delete(id);
    local.setLocalState(null);
    this.relayAgentPresence(local);
    local.doc.destroy();
    local.destroy();
  }

  private relayAgentPresence(local: awarenessProtocol.Awareness) {
    const update = awarenessProtocol.encodeAwarenessUpdate(local, [local.clientID]);
    awarenessProtocol.applyAwarenessUpdate(this.ensureAwareness(), update, "agent");
  }

  private async wouldBlankStoredContent(doc: Y.Doc, pageId: string): Promise<boolean> {
    if (Y.snapshot(doc).ds.clients.size > 0) return false;
    const { isBlankDocument, normaliseSnapshot } = await import("./yjs-blocks");
    const row = await this.readDocumentRow(pageId);
    try {
      return !isBlankDocument(normaliseSnapshot(this.parseSnapshot(row)));
    } catch {
      return !!row?.snapshot_json;
    }
  }

  async writeSnapshot(force: boolean): Promise<void> {
    const doc = this.doc;
    const pageId = this.pageId;
    if (!doc || !pageId) return;
    if (!this.dirty && !force) return;
    if (Date.now() < this.refusedUntil) return;
    const startedAt = Date.now();
    const previousTextHash = this.indexedTextHash;
    const httpMergedSeq = this.httpMergedSeq;
    this.dirty = false;
    this.dirtySince = 0;
    const claimed = this.ctx.storage.sql
      .exec("SELECT seq, file_id, user_id FROM file_claims ORDER BY seq")
      .toArray();
    await this.ctx.storage.put("dirty", false);

    const now = new Date().toISOString();
    const lastEditor = this.lastEditorId();
    const {
      snapshotJson,
      plainText,
      firstLine,
      entries,
      reminders,
      blank,
      textHash,
      blockIndexHash,
      remindersHash,
    } = await deriveSnapshot(doc);
    if (blank && (await this.wouldBlankStoredContent(doc, pageId))) {
      console.error("refusing to replace stored content with a blank document", pageId);
      this.flushHeld();
      return;
    }
    if (!blank) await this.markHadContent();
    const blockIndexChanged = blockIndexHash !== this.blockIndexHash;
    const remindersChanged = remindersHash !== this.remindersHash;
    const state = Y.encodeStateAsUpdate(doc);
    // The full state is already encoded, so fold the update log into it now, before
    // anything can await and append to the log, instead of encoding again at the next
    // 50-update compaction.
    if (this.updatesSinceCompact > 0 || this.held.length)
      try {
        this.writeBase(doc, state);
      } catch (e) {
        console.error("page document base could not be persisted", e);
        this.flushHeld();
      }

    // The stored document is about to be overwritten: keep it as a version first, so every
    // version is how the page looked at the end of an editing session.
    if (Date.now() - this.lastVersionAt > VERSION_INTERVAL_MS) {
      this.lastVersionAt = Date.now();
      await this.ctx.storage.put("lastVersionAt", this.lastVersionAt);
      try {
        await captureSessionVersion(this.env.DB, pageId);
      } catch (e) {
        console.error("page version could not be captured", e);
      }
    }

    const written = await this.env.DB.batch([
      this.env.DB.prepare(
        `INSERT INTO page_documents (page_id, snapshot_json, yjs_state, plain_text, snapshot_version, updated_at)
         SELECT ?, ?, ?, ?, '1', ? WHERE ${ACTIVE_WORKSPACE_GUARD}
         ON CONFLICT(page_id) DO UPDATE SET snapshot_json = excluded.snapshot_json,
           yjs_state = excluded.yjs_state, plain_text = excluded.plain_text, updated_at = excluded.updated_at`,
      ).bind(pageId, snapshotJson, state.buffer as ArrayBuffer, plainText, now, pageId),
      ...(blockIndexChanged
        ? [
            this.env.DB.prepare(
              `DELETE FROM page_block_index WHERE page_id = ? AND ${ACTIVE_WORKSPACE_GUARD}`,
            ).bind(pageId, pageId),
          ]
        : []),
      this.env.DB.prepare(
        `UPDATE pages SET last_edited_at = ?, last_edited_by = COALESCE(?, last_edited_by), updated_at = ?, first_line = ?
         WHERE id = ? AND workspace_id IN (SELECT id FROM workspace WHERE status = 'active')`,
      ).bind(now, lastEditor, now, firstLine, pageId),
      ...(remindersChanged ? reminderStatements(this.env.DB, pageId, reminders) : []),
      // The Worker's HTTP saves merged at load are in `state` now.
      ...(httpMergedSeq
        ? [
            this.env.DB.prepare(
              `DELETE FROM page_http_updates WHERE page_id = ? AND seq <= ? AND ${ACTIVE_WORKSPACE_GUARD}`,
            ).bind(pageId, httpMergedSeq, pageId),
          ]
        : []),
    ]);
    if (!written[0]?.meta?.changes) {
      this.dirty = true;
      await this.ctx.storage.put("dirty", true);
      this.refuseWrites();
      return;
    }
    if (remindersChanged) this.remindersHash = remindersHash;
    if (httpMergedSeq && this.httpMergedSeq === httpMergedSeq) this.httpMergedSeq = 0;

    // Index rows go out in chunks so we never hold one enormous statement array
    // alongside the encoded document.
    if (blockIndexChanged) await writeBlockIndex(this.env.DB, pageId, entries);
    if (blockIndexChanged) this.blockIndexHash = blockIndexHash;

    if (textHash !== this.indexedTextHash) {
      await this.env.JOBS.send({ type: "index_page", pageId });
      this.indexedTextHash = textHash;
    }
    await this.sendFileClaims(pageId, claimed);

    this.trace("snapshot", {
      ms: Date.now() - startedAt,
      json: snapshotJson.length,
      state: state.byteLength,
      blockIndex: blockIndexChanged,
      reindex: textHash !== previousTextHash,
    });
  }

  private async markHadContent(): Promise<void> {
    if (this.hadContent) return;
    this.hadContent = true;
    await this.ctx.storage.put("hadContent", true);
  }

  /**
   * The body's half of "was this page ever used?", asked when its creator leaves an untitled page
   * (see `discardUntouchedPage`). Answers from the live document, so edits that have not reached
   * D1 yet count, and refuses if the body holds anything now or ever did, if any file was placed
   * on it, or if anyone but the creator has it open. On yes the page is closed to writes at once,
   * in the same turn as the check, so nothing can be typed between the answer and the discard;
   * `/archived` with `false` opens it again if the discard then does not go ahead.
   */
  private async discardCheck(
    pageId: string,
    creatorId: string,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (this.pageId && this.pageId !== pageId) return { ok: false, reason: "wrong-page" };
    const doc = await this.ensureDoc(pageId);
    const { isBlankDocument, yDocToBlocks } = await import("./yjs-blocks");
    if (!isBlankDocument(yDocToBlocks(doc))) {
      await this.markHadContent();
      return { ok: false, reason: "body" };
    }
    if (this.hadContent) return { ok: false, reason: "body-history" };
    const claims = this.ctx.storage.sql.exec("SELECT 1 FROM file_claims LIMIT 1").toArray();
    if (claims.length) return { ok: false, reason: "files" };
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (attachment?.room) continue;
      if (attachment?.userId !== creatorId) return { ok: false, reason: "open-elsewhere" };
    }
    this.archived = true;
    await this.ctx.storage.put("archived", true);
    for (const socket of this.ctx.getWebSockets()) {
      if ((socket.deserializeAttachment() as Attachment | null)?.room) continue;
      try {
        this.sendDenied(socket, TRASHED_REASON);
      } catch {}
    }
    return { ok: true };
  }

  private lastEditorId(): string | null {
    if (this.lastEditor) return this.lastEditor;
    const row = this.ctx.storage.sql
      .exec("SELECT user_id FROM updates WHERE user_id IS NOT NULL ORDER BY seq DESC LIMIT 1")
      .toArray()[0];
    return (row?.user_id as string) ?? null;
  }

  async activeUsers(): Promise<Attachment[]> {
    return this.ctx
      .getWebSockets()
      .map((s) => s.deserializeAttachment() as Attachment | null)
      .filter((a): a is Attachment => !!a);
  }
}
