import { env, runInDurableObject } from "cloudflare:test";
import {
  REQ_DO,
  RES_READONLY,
  RES_VIA_DO,
  decodeSyncResponse,
  encodeSyncRequest,
} from "@/lib/collab-http";
import { runWithEnv } from "@/server/cf";
import { soloSync } from "@/server/collab/http-save";
import { blocksToYDoc } from "@/server/durable-objects/yjs-blocks";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { beforeAll, describe, expect, it } from "vitest";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active')`,
  `CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, title TEXT, workspace_id TEXT, last_edited_at TEXT, last_edited_by TEXT, updated_at TEXT, icon_json TEXT, cover_json TEXT, description TEXT, archived INTEGER NOT NULL DEFAULT 0, first_line TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS page_versions (id TEXT PRIMARY KEY, page_id TEXT NOT NULL, snapshot_json TEXT, properties_json TEXT, title TEXT, icon_json TEXT, cover_json TEXT, description TEXT, plain_text TEXT, created_by TEXT, created_at TEXT NOT NULL, reason TEXT NOT NULL DEFAULT 'interval')`,
  `CREATE TABLE IF NOT EXISTS property_values (page_id TEXT NOT NULL, property_id TEXT NOT NULL, value_json TEXT, PRIMARY KEY (page_id, property_id))`,
  `CREATE TABLE IF NOT EXISTS page_documents (page_id TEXT PRIMARY KEY, snapshot_json TEXT, yjs_state BLOB, plain_text TEXT, snapshot_version TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS workspace_members (workspace_id TEXT, user_id TEXT, status TEXT, PRIMARY KEY (workspace_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS page_block_index (page_id TEXT, block_id TEXT, block_type TEXT, ref_page_id TEXT, ref_database_id TEXT, ref_view_id TEXT, ref_file_id TEXT, PRIMARY KEY (page_id, block_id))`,
  `CREATE TABLE IF NOT EXISTS page_reminders (page_id TEXT NOT NULL, block_id TEXT NOT NULL, mention_key TEXT NOT NULL, user_id TEXT NOT NULL, remind_at TEXT NOT NULL, workspace_id TEXT NOT NULL, sent_at TEXT, PRIMARY KEY (page_id, mention_key))`,
  `CREATE TABLE IF NOT EXISTS room_occupancy (room_id TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS page_http_updates (seq INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, page_id TEXT NOT NULL, bytes BLOB NOT NULL, user_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS page_http_state (page_id TEXT PRIMARY KEY NOT NULL, text_hash TEXT, block_hash TEXT, reminders_hash TEXT, version_at INTEGER NOT NULL DEFAULT 0, doc_at TEXT)`,
];

const blocks = [
  {
    id: "seed-para",
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: "Seeded body", styles: {} }],
    children: [],
  },
];

const stubFor = (pageId: string) => env.PAGE_DOC.get(env.PAGE_DOC.idFromName(pageId));

async function seed(pageId: string, withState = true): Promise<Uint8Array> {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace (id, status) VALUES ('ws-h', 'active')",
  ).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES (?, 'HTTP', 'ws-h', '2026-01-01')",
  )
    .bind(pageId)
    .run();
  const state = Y.encodeStateAsUpdate(blocksToYDoc(blocks));
  await env.DB.prepare(
    "INSERT OR REPLACE INTO page_documents (page_id, snapshot_json, yjs_state, plain_text, snapshot_version, updated_at) VALUES (?, ?, ?, 'Seeded body', '1', '2026-01-01')",
  )
    .bind(pageId, JSON.stringify(blocks), withState ? (state.slice().buffer as ArrayBuffer) : null)
    .run();
  return state;
}

function paragraph(text: string): Y.XmlElement {
  const container = new Y.XmlElement("blockContainer");
  container.setAttribute("id", `b-${text.replace(/\W/g, "")}`);
  const content = new Y.XmlElement("paragraph");
  const node = new Y.XmlText();
  node.insert(0, text);
  content.insert(0, [node]);
  container.insert(0, [content]);
  return container;
}

function type(doc: Y.Doc, text: string) {
  doc.transact(() => {
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    group.insert(group.length, [paragraph(text)]);
  });
}

const hasText = (doc: Y.Doc, text: string) =>
  doc.getXmlFragment("document").toString().includes(text);

const waitFor = async (check: () => Promise<boolean>, ms = 5000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

const solo = (pageId: string, doc: Y.Doc, update: Uint8Array, pend: number | null = null) =>
  runWithEnv(env as never, null, () =>
    soloSync(
      pageId,
      "alice",
      { update, stateVector: Y.encodeStateVector(doc) },
      false,
      { doc_at: "2026-01-01", pend },
      env.DB,
    ),
  );

async function httpSync(
  pageId: string,
  doc: Y.Doc,
  options: { update?: Uint8Array; awareness?: Uint8Array; role?: string; flags?: number } = {},
) {
  const body = encodeSyncRequest({
    flags: options.flags ?? REQ_DO,
    clientId: doc.clientID,
    rev: "",
    stateVector: Y.encodeStateVector(doc),
    update: options.update ?? new Uint8Array(0),
    awareness: options.awareness ?? new Uint8Array(0),
    eventEpoch: "",
    eventSeq: 0,
  });
  const res = await stubFor(pageId).fetch(`https://do/http-sync?pageId=${pageId}`, {
    method: "POST",
    body: body as Uint8Array<ArrayBuffer>,
    headers: {
      "x-easel-user": "bob",
      "x-easel-role": options.role ?? "edit",
      "x-easel-name": "Bob",
      "x-easel-color": "#123456",
    },
  });
  expect(res.status).toBe(200);
  const decoded = decodeSyncResponse(new Uint8Array(await res.arrayBuffer()))!;
  if (decoded.diff.byteLength) Y.applyUpdate(doc, decoded.diff, "server");
  return decoded;
}

async function openSocket(pageId: string, userId = "carol") {
  const res = await stubFor(pageId).fetch(`https://do/ws?pageId=${pageId}`, {
    headers: {
      upgrade: "websocket",
      "x-easel-user": userId,
      "x-easel-role": "edit",
      "x-easel-name": "Carol",
      "x-easel-color": "#2383e2",
    },
  });
  const socket = res.webSocket!;
  socket.accept();
  const doc = new Y.Doc();
  const presence: number[] = [];
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") return;
    const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
    const kind = decoding.readVarUint(decoder);
    if (kind === 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.readSyncMessage(decoder, encoder, doc, "remote");
      if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder));
    } else if (kind === 1) {
      const update = decoding.readVarUint8Array(decoder);
      const d = decoding.createDecoder(update);
      for (let i = decoding.readVarUint(d); i > 0; i--) {
        presence.push(decoding.readVarUint(d));
        decoding.readVarUint(d);
        decoding.readVarString(d);
      }
    }
  });
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === "remote") return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeUpdate(encoder, update);
    socket.send(encoding.toUint8Array(encoder));
  });
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeSyncStep1(encoder, doc);
  socket.send(encoding.toUint8Array(encoder));
  await waitFor(async () => hasText(doc, "Seeded body"));
  return { socket, doc, presence };
}

describe("HTTP fallback", () => {
  beforeAll(async () => {
    for (const statement of SCHEMA) await env.DB.prepare(statement).run();
  });

  it("saves a solo edit to D1 without the object, which folds it in when it next loads", async () => {
    const pageId = "http-solo";
    const state = await seed(pageId);
    const client = new Y.Doc();
    Y.applyUpdate(client, state);
    const before = Y.encodeStateVector(client);
    type(client, "typed over http");
    const result = await solo(pageId, client, Y.encodeStateAsUpdate(client, before));
    expect(result).not.toBe("seed");

    const row = await env.DB.prepare(
      "SELECT plain_text, yjs_state FROM page_documents WHERE page_id = ?",
    )
      .bind(pageId)
      .first<{ plain_text: string; yjs_state: ArrayBuffer }>();
    // Readers see the edit; the Yjs state the object owns is left alone.
    expect(row?.plain_text).toContain("typed over http");
    const stored = new Y.Doc();
    Y.applyUpdate(stored, new Uint8Array(row!.yjs_state));
    expect(hasText(stored, "typed over http")).toBe(false);
    const pending = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM page_http_updates WHERE page_id = ?",
    )
      .bind(pageId)
      .first<{ n: number }>();
    expect(pending?.n).toBe(1);
    const first = await env.DB.prepare("SELECT first_line, last_edited_by FROM pages WHERE id = ?")
      .bind(pageId)
      .first<{ first_line: string; last_edited_by: string }>();
    expect(first?.last_edited_by).toBe("alice");

    // Someone opens the page over a socket: the object loads it with the HTTP save in.
    const peer = await openSocket(pageId);
    expect(await waitFor(async () => hasText(peer.doc, "typed over http"))).toBe(true);
    expect(
      await env.DB.prepare("SELECT 1 AS ok FROM room_occupancy WHERE room_id = ?")
        .bind(`page:${pageId}`)
        .first(),
    ).not.toBeNull();

    // Its next snapshot carries the save in its Yjs state and deletes the row.
    await stubFor(pageId).fetch(`https://do/snapshot?pageId=${pageId}`);
    expect(
      await waitFor(async () => {
        const n = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM page_http_updates WHERE page_id = ?",
        )
          .bind(pageId)
          .first<{ n: number }>();
        return n?.n === 0;
      }),
    ).toBe(true);
    const after = await env.DB.prepare("SELECT yjs_state FROM page_documents WHERE page_id = ?")
      .bind(pageId)
      .first<{ yjs_state: ArrayBuffer }>();
    const merged = new Y.Doc();
    Y.applyUpdate(merged, new Uint8Array(after!.yjs_state));
    expect(hasText(merged, "typed over http")).toBe(true);

    peer.socket.close();
    expect(
      await waitFor(
        async () =>
          !(await env.DB.prepare("SELECT 1 AS ok FROM room_occupancy WHERE room_id = ?")
            .bind(`page:${pageId}`)
            .first()),
      ),
    ).toBe(true);
  });

  it("hands a client that has nothing what the page holds, including earlier HTTP saves", async () => {
    const pageId = "http-catch-up";
    const state = await seed(pageId);
    const writer = new Y.Doc();
    Y.applyUpdate(writer, state);
    const before = Y.encodeStateVector(writer);
    type(writer, "an earlier save");
    await solo(pageId, writer, Y.encodeStateAsUpdate(writer, before));

    const fresh = new Y.Doc();
    const result = await solo(pageId, fresh, new Uint8Array(0), 1);
    if (result === "seed") throw new Error("unexpected seed");
    Y.applyUpdate(fresh, result.diff);
    expect(hasText(fresh, "Seeded body")).toBe(true);
    expect(hasText(fresh, "an earlier save")).toBe(true);
  });

  it("leaves a page with no Yjs state in D1 to the object, which seeds it", async () => {
    const pageId = "http-seed";
    await seed(pageId, false);
    const client = new Y.Doc();
    expect(await solo(pageId, client, new Uint8Array(0))).toBe("seed");
    const res = await stubFor(pageId).fetch(`https://do/http-sync?pageId=${pageId}&seed=1`, {
      method: "POST",
      body: encodeSyncRequest({
        flags: 0,
        clientId: client.clientID,
        rev: "",
        stateVector: Y.encodeStateVector(client),
        update: new Uint8Array(0),
        awareness: new Uint8Array(0),
        eventEpoch: "",
        eventSeq: 0,
      }) as Uint8Array<ArrayBuffer>,
      headers: { "x-easel-user": "bob", "x-easel-role": "edit" },
    });
    const decoded = decodeSyncResponse(new Uint8Array(await res.arrayBuffer()))!;
    Y.applyUpdate(client, decoded.diff);
    expect(hasText(client, "Seeded body")).toBe(true);
    const row = await env.DB.prepare("SELECT yjs_state FROM page_documents WHERE page_id = ?")
      .bind(pageId)
      .first<{ yjs_state: ArrayBuffer | null }>();
    expect(row?.yjs_state).not.toBeNull();
  });

  it("relays a collaborating HTTP client's edits and cursor to sockets, and theirs back", async () => {
    const pageId = "http-collab";
    await seed(pageId);
    const peer = await openSocket(pageId);

    const client = new Y.Doc();
    const first = await httpSync(pageId, client);
    expect(first.flags & RES_VIA_DO).toBeTruthy();
    expect(first.peers).toBe(1);
    expect(hasText(client, "Seeded body")).toBe(true);

    const before = Y.encodeStateVector(client);
    type(client, "from http");
    const awareness = new awarenessProtocol.Awareness(client);
    clearInterval(awareness._checkInterval);
    awareness.setLocalStateField("user", { name: "Bob" });
    await httpSync(pageId, client, {
      update: Y.encodeStateAsUpdate(client, before),
      awareness: awarenessProtocol.encodeAwarenessUpdate(awareness, [client.clientID]),
    });
    expect(await waitFor(async () => hasText(peer.doc, "from http"))).toBe(true);
    expect(await waitFor(async () => peer.presence.includes(client.clientID))).toBe(true);

    type(peer.doc, "from the socket");
    expect(
      await waitFor(async () => {
        await httpSync(pageId, client);
        return hasText(client, "from the socket");
      }),
    ).toBe(true);

    // A client may only speak for its own cursor.
    const forged = new awarenessProtocol.Awareness(new Y.Doc());
    clearInterval(forged._checkInterval);
    forged.setLocalStateField("user", { name: "Mallory" });
    const seen = peer.presence.length;
    await httpSync(pageId, client, {
      awareness: awarenessProtocol.encodeAwarenessUpdate(forged, [forged.clientID]),
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(peer.presence.slice(seen)).not.toContain(forged.clientID);
    awareness.destroy();
    peer.socket.close();
  });

  it("drops a viewer's update and says why", async () => {
    const pageId = "http-viewer";
    const state = await seed(pageId);
    const client = new Y.Doc();
    Y.applyUpdate(client, state);
    const before = Y.encodeStateVector(client);
    type(client, "not allowed");
    const res = await httpSync(pageId, client, {
      update: Y.encodeStateAsUpdate(client, before),
      role: "view",
    });
    expect(res.flags & RES_READONLY).toBeTruthy();
    expect(res.reason).toBe("You have view-only access");
    const holds = await runInDurableObject(stubFor(pageId), async (instance: unknown) => {
      const doc = (instance as { doc: Y.Doc | null }).doc;
      return doc ? hasText(doc, "not allowed") : false;
    });
    expect(holds).toBe(false);
  });
});
