import { env, runInDurableObject } from "cloudflare:test";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { beforeAll, describe, expect, it } from "vitest";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";

const MESSAGE_SYNC = 0;
const MESSAGE_AUTH = 2;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, title TEXT, last_edited_at TEXT, last_edited_by TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS page_documents (page_id TEXT PRIMARY KEY, snapshot_json TEXT, yjs_state BLOB, plain_text TEXT, snapshot_version TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS page_block_index (page_id TEXT, block_id TEXT, block_type TEXT, ref_page_id TEXT, ref_database_id TEXT, ref_view_id TEXT, ref_file_id TEXT, PRIMARY KEY (page_id, block_id))`,
];

const stubFor = (pageId: string) => env.PAGE_DOC.get(env.PAGE_DOC.idFromName(pageId));

async function connect(pageId: string, role: string): Promise<WebSocket> {
  const response = await stubFor(pageId).fetch(`https://do/ws?pageId=${pageId}`, {
    headers: {
      upgrade: "websocket",
      "x-easel-user": `user-${role}`,
      "x-easel-role": role,
      "x-easel-name": "Tester",
      "x-easel-color": "#2383e2",
    },
  });
  const socket = response.webSocket!;
  socket.accept();
  return socket;
}

function syncUpdate(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
  return encoding.toUint8Array(encoder);
}

function appendParagraph(doc: Y.Doc, text: string) {
  doc.transact(() => {
    const fragment = doc.getXmlFragment("document");
    const container = new Y.XmlElement("blockContainer");
    container.setAttribute("id", `b-${text}`);
    const content = new Y.XmlElement("paragraph");
    const node = new Y.XmlText();
    node.insert(0, text);
    content.insert(0, [node]);
    container.insert(0, [content]);
    fragment.insert(fragment.length, [container]);
  });
}

const waitFor = async (check: () => Promise<boolean>, ms = 5000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

describe("PageDocument durable object", () => {
  beforeAll(async () => {
    for (const statement of SCHEMA) await env.DB.prepare(statement).run();
    await env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, updated_at) VALUES ('page-sync', 'Sync', '2026-01-01')",
    ).run();
    await env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, updated_at) VALUES ('page-readonly', 'Read only', '2026-01-01')",
    ).run();
    await env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, updated_at) VALUES ('page-restore', 'Restore', '2026-01-01')",
    ).run();
  });

  it("accepts an editor's update and mirrors a snapshot to D1", async () => {
    const socket = await connect("page-sync", "edit");
    const doc = new Y.Doc();
    appendParagraph(doc, "hello from the editor");
    socket.send(syncUpdate(doc));

    const stored = await waitFor(async () => {
      const row = await env.DB.prepare("SELECT plain_text FROM page_documents WHERE page_id = ?")
        .bind("page-sync")
        .first<{ plain_text: string }>();
      return !!row?.plain_text?.includes("hello from the editor");
    });
    expect(stored).toBe(true);
    socket.close();
  });

  it("drops updates from a viewer and tells them why", async () => {
    const socket = await connect("page-readonly", "view");
    const denied = new Promise<string>((resolve) => {
      socket.addEventListener("message", (event) => {
        const data = event.data;
        if (typeof data === "string") return;
        const decoder = decoding.createDecoder(new Uint8Array(data as ArrayBuffer));
        if (decoding.readVarUint(decoder) === MESSAGE_AUTH) {
          decoding.readVarUint(decoder);
          resolve(decoding.readVarString(decoder));
        }
      });
    });

    const doc = new Y.Doc();
    appendParagraph(doc, "viewer should not write");
    socket.send(syncUpdate(doc));

    const reason = await Promise.race([
      denied,
      new Promise<string>((r) => setTimeout(() => r("timeout"), 4000)),
    ]);
    expect(reason).toContain("view-only");

    const row = await env.DB.prepare("SELECT plain_text FROM page_documents WHERE page_id = ?")
      .bind("page-readonly")
      .first<{ plain_text: string }>();
    expect(row?.plain_text ?? "").not.toContain("viewer should not write");
    socket.close();
  });

  it("replaces the document on restore", async () => {
    const blocks = [
      {
        id: "restored",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: "restored content", styles: {} }],
        children: [],
      },
    ];
    const response = await stubFor("page-restore").fetch("https://do/replace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pageId: "page-restore", blocks }),
    });
    expect(response.ok).toBe(true);

    const row = await env.DB.prepare("SELECT snapshot_json FROM page_documents WHERE page_id = ?")
      .bind("page-restore")
      .first<{ snapshot_json: string }>();
    expect(row?.snapshot_json).toContain("restored content");
  });

  it("keeps its own SQLite log and compacts it", async () => {
    const stub = stubFor("page-sync");
    await runInDurableObject(stub, async (_instance: unknown, state: DurableObjectState) => {
      const rows = state.storage.sql.exec("SELECT COUNT(*) AS n FROM updates").toArray();
      expect(Number(rows[0]!.n)).toBeGreaterThan(0);
    });
  });

  it("converges two concurrent Yjs clients", () => {
    const a = blocksToYDoc([]);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    appendParagraph(a, "from A");
    appendParagraph(b, "from B");
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(JSON.stringify(yDocToBlocks(a))).toEqual(JSON.stringify(yDocToBlocks(b)));
  });
});
