import { DurableObject } from "cloudflare:workers";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import type { EaselEnv } from "../cf";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_AUTH = 2;
const MESSAGE_CUSTOM = 5;

const COMPACT_EVERY = 200;
const QUIET_MS = 30_000;
const SNAPSHOT_DEBOUNCE_MS = 2000;
const VERSION_INTERVAL_MS = 10 * 60 * 1000;

type Attachment = { userId: string; role: string; name: string; color: string };

export class PageDocument extends DurableObject<EaselEnv> {
  private doc: Y.Doc | null = null;
  private awareness: awarenessProtocol.Awareness | null = null;
  private pageId: string | null = null;
  private updatesSinceCompact = 0;
  private dirty = false;
  private lastVersionAt = 0;
  private hadEditors = false;

  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, bytes BLOB, ts TEXT, user_id TEXT)",
      );
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)",
      );
      this.pageId = ((await this.ctx.storage.get<string>("pageId")) ?? null) as string | null;
      this.lastVersionAt = (await this.ctx.storage.get<number>("lastVersionAt")) ?? 0;
    });
  }

  private async ensureDoc(pageId: string): Promise<Y.Doc> {
    if (this.doc) return this.doc;
    this.pageId = pageId;
    await this.ctx.storage.put("pageId", pageId);
    const doc = new Y.Doc();
    const rows = this.ctx.storage.sql.exec("SELECT bytes FROM updates ORDER BY seq").toArray();
    if (rows.length) {
      Y.transact(doc, () => {
        for (const row of rows) Y.applyUpdate(doc, new Uint8Array(row.bytes as ArrayBuffer));
      });
      this.updatesSinceCompact = rows.length;
    } else {
      await this.hydrateFromD1(doc, pageId);
    }
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      this.persistUpdate(update, typeof origin === "string" ? origin : null);
    });
    this.doc = doc;
    this.awareness = new awarenessProtocol.Awareness(doc);
    this.awareness.on("update", this.onAwarenessUpdate);
    return doc;
  }

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (!this.awareness) return;
    const changed = [...added, ...updated, ...removed];
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
    );
    this.broadcast(encoding.toUint8Array(encoder), origin as WebSocket | null);
  };

  private async hydrateFromD1(doc: Y.Doc, pageId: string): Promise<void> {
    const row = await this.env.DB.prepare(
      "SELECT yjs_state, snapshot_json FROM page_documents WHERE page_id = ?",
    )
      .bind(pageId)
      .first<{ yjs_state: ArrayBuffer | null; snapshot_json: string | null }>();
    if (row?.yjs_state) {
      Y.applyUpdate(doc, new Uint8Array(row.yjs_state));
      return;
    }
    if (row?.snapshot_json) {
      try {
        const blocks = JSON.parse(row.snapshot_json);
        if (Array.isArray(blocks) && blocks.length) {
          const { blocksToYDoc } = await import("./yjs-blocks");
          const seeded = blocksToYDoc(blocks);
          Y.applyUpdate(doc, Y.encodeStateAsUpdate(seeded));
        }
      } catch (e) {
        console.error("hydrate failed", e);
      }
    }
  }

  private persistUpdate(update: Uint8Array, userId: string | null): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, ?)",
      update.buffer as ArrayBuffer,
      new Date().toISOString(),
      userId,
    );
    this.updatesSinceCompact++;
    this.dirty = true;
    if (this.updatesSinceCompact >= COMPACT_EVERY) void this.compact();
    void this.ctx.storage.setAlarm(Date.now() + SNAPSHOT_DEBOUNCE_MS);
  }

  private async compact(): Promise<void> {
    if (!this.doc) return;
    const state = Y.encodeStateAsUpdate(this.doc);
    this.ctx.storage.sql.exec("DELETE FROM updates");
    this.ctx.storage.sql.exec(
      "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, NULL)",
      state.buffer as ArrayBuffer,
      new Date().toISOString(),
    );
    this.updatesSinceCompact = 1;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith("/replace")) {
      const body = (await request.json()) as { pageId: string; blocks: any[] };
      await this.replaceDocument(body.pageId, body.blocks);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/broadcast")) {
      const body = (await request.json()) as { event: string; payload?: unknown };
      this.broadcastCustom(body.event, body.payload);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/snapshot")) {
      const pageId = url.searchParams.get("pageId") ?? this.pageId;
      if (pageId) await this.ensureDoc(pageId);
      await this.writeSnapshot(true);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/lock")) {
      const body = (await request.json()) as { locked: boolean };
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

    const doc = await this.ensureDoc(pageId);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, role, name, color } satisfies Attachment);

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
      if (message === "ping") ws.send("pong");
      return;
    }
    const attachment = ws.deserializeAttachment() as Attachment | null;
    const doc = this.doc ?? (this.pageId ? await this.ensureDoc(this.pageId) : null);
    if (!doc || !this.awareness) return;

    const locked = (await this.ctx.storage.get<boolean>("locked")) ?? false;
    const readOnly = !attachment || !["edit", "full"].includes(attachment.role) || locked;

    const decoder = decoding.createDecoder(new Uint8Array(message));
    const messageType = decoding.readVarUint(decoder);

    switch (messageType) {
      case MESSAGE_SYNC: {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncType = decoding.readVarUint(decoder);
        decoder.pos--;
        if (syncType === syncProtocol.messageYjsUpdate && readOnly) {
          this.sendDenied(ws, locked ? "This page is locked" : "You have view-only access");
          return;
        }
        syncProtocol.readSyncMessage(decoder, encoder, doc, attachment?.userId ?? null);
        if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
        if (syncType === syncProtocol.messageYjsUpdate) {
          const update = new Uint8Array(message);
          this.broadcastRaw(update, ws);
          this.hadEditors = true;
        }
        break;
      }
      case MESSAGE_AWARENESS: {
        awarenessProtocol.applyAwarenessUpdate(
          this.awareness,
          decoding.readVarUint8Array(decoder),
          ws,
        );
        break;
      }
      case MESSAGE_CUSTOM: {
        const event = decoding.readVarString(decoder);
        this.broadcastCustom(event, undefined, ws);
        break;
      }
      default:
        break;
    }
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

  broadcastCustom(event: string, payload?: unknown, exclude?: WebSocket | null): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_CUSTOM);
    encoding.writeVarString(encoder, event);
    encoding.writeVarString(encoder, JSON.stringify(payload ?? null));
    this.broadcastRaw(encoding.toUint8Array(encoder), exclude);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    if (this.awareness) {
      const ids = [...this.awareness.getStates().keys()];
      awarenessProtocol.removeAwarenessStates(
        this.awareness,
        ids.filter(() => false),
        ws,
      );
    }
    if (this.ctx.getWebSockets().length <= 1 && this.hadEditors) {
      this.hadEditors = false;
      await this.writeSnapshot(true);
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  override async alarm(): Promise<void> {
    await this.writeSnapshot(false);
  }

  async replaceDocument(pageId: string, blocks: any[]): Promise<void> {
    const { blocksToYDoc } = await import("./yjs-blocks");
    const fresh = blocksToYDoc(blocks ?? []);
    const doc = await this.ensureDoc(pageId);
    const current = Y.encodeStateAsUpdate(doc);
    const undo = Y.diffUpdate(current, Y.encodeStateVectorFromUpdate(current));
    void undo;
    doc.transact(() => {
      const fragment = doc.getXmlFragment("document");
      fragment.delete(0, fragment.length);
    });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(fresh));
    await this.compact();
    await this.writeSnapshot(true);
    this.broadcastCustom("document_replaced", { pageId });
  }

  async writeSnapshot(force: boolean): Promise<void> {
    if (!this.doc || !this.pageId) return;
    if (!this.dirty && !force) return;
    this.dirty = false;

    const { yDocToBlocks, blocksToPlainText, extractBlockIndex } = await import("./yjs-blocks");
    const blocks = yDocToBlocks(this.doc);
    const plainText = blocksToPlainText(blocks);
    const state = Y.encodeStateAsUpdate(this.doc);
    const now = new Date().toISOString();

    const statements: D1PreparedStatement[] = [
      this.env.DB.prepare(
        `INSERT INTO page_documents (page_id, snapshot_json, yjs_state, plain_text, snapshot_version, updated_at)
         VALUES (?, ?, ?, ?, '1', ?)
         ON CONFLICT(page_id) DO UPDATE SET snapshot_json = excluded.snapshot_json,
           yjs_state = excluded.yjs_state, plain_text = excluded.plain_text, updated_at = excluded.updated_at`,
      ).bind(this.pageId, JSON.stringify(blocks), state.buffer as ArrayBuffer, plainText, now),
      this.env.DB.prepare("DELETE FROM page_block_index WHERE page_id = ?").bind(this.pageId),
    ];

    const entries = extractBlockIndex(blocks);
    const seen = new Set<string>();
    for (const entry of entries.slice(0, 500)) {
      if (seen.has(entry.blockId)) continue;
      seen.add(entry.blockId);
      statements.push(
        this.env.DB.prepare(
          `INSERT OR REPLACE INTO page_block_index (page_id, block_id, block_type, ref_page_id, ref_database_id, ref_view_id, ref_file_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          this.pageId,
          entry.blockId,
          entry.blockType,
          entry.refPageId ?? null,
          entry.refDatabaseId ?? null,
          entry.refViewId ?? null,
          entry.refFileId ?? null,
        ),
      );
    }

    const lastEditor = this.lastEditorId();
    statements.push(
      this.env.DB.prepare(
        "UPDATE pages SET last_edited_at = ?, last_edited_by = COALESCE(?, last_edited_by), updated_at = ? WHERE id = ?",
      ).bind(now, lastEditor, now, this.pageId),
    );

    await this.env.DB.batch(statements);
    await this.env.JOBS.send({ type: "index_page", pageId: this.pageId });

    const elapsed = Date.now() - this.lastVersionAt;
    if (elapsed > VERSION_INTERVAL_MS) {
      this.lastVersionAt = Date.now();
      await this.ctx.storage.put("lastVersionAt", this.lastVersionAt);
      await this.env.JOBS.send({
        type: "maybe_version",
        pageId: this.pageId,
        reason: "interval",
        actorId: lastEditor,
      });
    }
  }

  private lastEditorId(): string | null {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (attachment && ["edit", "full"].includes(attachment.role)) return attachment.userId;
    }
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
