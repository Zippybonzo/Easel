import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { beforeAll, describe, expect, it } from "vitest";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_AUTH = 2;
const MESSAGE_CUSTOM = 5;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active')`,
  `CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, title TEXT, workspace_id TEXT, last_edited_at TEXT, last_edited_by TEXT, updated_at TEXT, icon_json TEXT, cover_json TEXT, description TEXT, archived INTEGER NOT NULL DEFAULT 0, first_line TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS page_versions (id TEXT PRIMARY KEY, page_id TEXT NOT NULL, snapshot_json TEXT, properties_json TEXT, title TEXT, icon_json TEXT, cover_json TEXT, description TEXT, plain_text TEXT, created_by TEXT, created_at TEXT NOT NULL, reason TEXT NOT NULL DEFAULT 'interval')`,
  `CREATE TABLE IF NOT EXISTS property_values (page_id TEXT NOT NULL, property_id TEXT NOT NULL, value_json TEXT, PRIMARY KEY (page_id, property_id))`,
  `CREATE TABLE IF NOT EXISTS page_documents (page_id TEXT PRIMARY KEY, snapshot_json TEXT, yjs_state BLOB, plain_text TEXT, snapshot_version TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS workspace_members (workspace_id TEXT, user_id TEXT, status TEXT, PRIMARY KEY (workspace_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS page_block_index (page_id TEXT, block_id TEXT, block_type TEXT, ref_page_id TEXT, ref_database_id TEXT, ref_view_id TEXT, ref_file_id TEXT, PRIMARY KEY (page_id, block_id))`,
  `CREATE TABLE IF NOT EXISTS room_occupancy (room_id TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS page_http_updates (seq INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, page_id TEXT NOT NULL, bytes BLOB NOT NULL, user_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS page_reminders (page_id TEXT NOT NULL, block_id TEXT NOT NULL, mention_key TEXT NOT NULL, user_id TEXT NOT NULL, remind_at TEXT NOT NULL, workspace_id TEXT NOT NULL, sent_at TEXT, PRIMARY KEY (page_id, mention_key))`,
];

async function prepareSchema() {
  for (const statement of SCHEMA) await env.DB.prepare(statement).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace (id, status) VALUES ('ws-a', 'active')",
  ).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace (id, status) VALUES ('ws-off', 'suspended')",
  ).run();
}

const stubFor = (pageId: string) => env.PAGE_DOC.get(env.PAGE_DOC.idFromName(pageId));

async function upgrade(pageId: string, role: string, userId = `user-${role}`): Promise<Response> {
  return stubFor(pageId).fetch(`https://do/ws?pageId=${pageId}`, {
    headers: {
      upgrade: "websocket",
      "x-easel-user": userId,
      "x-easel-role": role,
      "x-easel-name": "Tester",
      "x-easel-color": "#2383e2",
    },
  });
}

async function connect(pageId: string, role: string): Promise<WebSocket> {
  const socket = (await upgrade(pageId, role)).webSocket!;
  socket.accept();
  return socket;
}

type PresenceEntry = { clientID: number; clock: number; state: unknown };

type Client = {
  socket: WebSocket;
  doc: Y.Doc;
  denied: string[];
  events: string[];
  presence: PresenceEntry[];
  close: () => void;
};

function readPresence(update: Uint8Array): PresenceEntry[] {
  const decoder = decoding.createDecoder(update);
  const entries: PresenceEntry[] = [];
  for (let i = decoding.readVarUint(decoder); i > 0; i--)
    entries.push({
      clientID: decoding.readVarUint(decoder),
      clock: decoding.readVarUint(decoder),
      state: JSON.parse(decoding.readVarString(decoder)),
    });
  return entries;
}

function presenceMessage(clientID: number, clock: number, state: unknown): Uint8Array {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, 1);
  encoding.writeVarUint(update, clientID);
  encoding.writeVarUint(update, clock);
  encoding.writeVarString(update, JSON.stringify(state));
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(encoder, encoding.toUint8Array(update));
  return encoding.toUint8Array(encoder);
}

async function openClient(
  pageId: string,
  role: string,
  options: { userId?: string; doc?: Y.Doc } = {},
): Promise<Client> {
  const response = await upgrade(pageId, role, options.userId);
  const socket = response.webSocket;
  if (!socket) throw new Error(`upgrade refused with ${response.status}`);
  socket.accept();
  const doc = options.doc ?? new Y.Doc();
  const denied: string[] = [];
  const events: string[] = [];
  const presence: PresenceEntry[] = [];
  let markSynced = () => {};
  const synced = new Promise<void>((resolve) => {
    markSynced = resolve;
  });
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") return;
    const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
    const type = decoding.readVarUint(decoder);
    if (type === MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      const syncType = syncProtocol.readSyncMessage(decoder, encoder, doc, "remote");
      if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder));
      if (syncType === syncProtocol.messageYjsSyncStep2) markSynced();
    } else if (type === MESSAGE_AUTH) {
      decoding.readVarUint(decoder);
      denied.push(decoding.readVarString(decoder));
    } else if (type === MESSAGE_AWARENESS)
      presence.push(...readPresence(decoding.readVarUint8Array(decoder)));
    else if (type === MESSAGE_CUSTOM) events.push(decoding.readVarString(decoder));
  });
  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === "remote") return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    socket.send(encoding.toUint8Array(encoder));
  };
  doc.on("update", onUpdate);
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  socket.send(encoding.toUint8Array(encoder));
  await Promise.race([synced, new Promise((r) => setTimeout(r, 4000))]);
  return {
    socket,
    doc,
    denied,
    events,
    presence,
    close: () => {
      doc.off("update", onUpdate);
      socket.close();
    },
  };
}

function syncUpdate(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
  return encoding.toUint8Array(encoder);
}

function paragraphContainer(text: string): Y.XmlElement {
  const container = new Y.XmlElement("blockContainer");
  container.setAttribute("id", `b-${text}`);
  const content = new Y.XmlElement("paragraph");
  const node = new Y.XmlText();
  node.insert(0, text);
  content.insert(0, [node]);
  container.insert(0, [content]);
  return container;
}

function appendParagraph(doc: Y.Doc, text: string) {
  doc.transact(() => {
    const fragment = doc.getXmlFragment("document");
    fragment.insert(fragment.length, [paragraphContainer(text)]);
  });
}

function appendToGroup(doc: Y.Doc, text: string) {
  doc.transact(() => {
    const group = doc.getXmlFragment("document").get(0) as Y.XmlElement;
    group.insert(group.length, [paragraphContainer(text)]);
  });
}

const plain = (doc: Y.Doc) =>
  JSON.stringify(yDocToBlocks(doc).map((block) => [block.type, block.content]));

const waitFor = async (check: () => Promise<boolean>, ms = 5000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const documentRow = (pageId: string) =>
  env.DB.prepare(
    "SELECT snapshot_json, plain_text, yjs_state FROM page_documents WHERE page_id = ?",
  )
    .bind(pageId)
    .first<{
      snapshot_json: string | null;
      plain_text: string | null;
      yjs_state: ArrayBuffer | null;
    }>();

async function seedPage(
  pageId: string,
  snapshot: string,
  state: Uint8Array | null = null,
  workspaceId = "ws-a",
) {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES (?, 'Seeded', ?, '2026-01-01')",
  )
    .bind(pageId, workspaceId)
    .run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO page_documents (page_id, snapshot_json, yjs_state, plain_text, snapshot_version, updated_at) VALUES (?, ?, ?, '', '1', '2026-01-01')",
  )
    .bind(pageId, snapshot, state ? (state.buffer as ArrayBuffer) : null)
    .run();
}

async function evict(pageId: string) {
  await runInDurableObject(stubFor(pageId), async (instance: unknown) => {
    const target = instance as { awareness: { destroy(): void } | null; doc: Y.Doc | null };
    target.awareness?.destroy();
    target.awareness = null;
    target.doc?.destroy();
    target.doc = null;
  });
}

const forceSnapshot = (pageId: string) =>
  stubFor(pageId).fetch(`https://do/snapshot?pageId=${pageId}`);

function storedDoc(state: DurableObjectState): Y.Doc {
  const parts = state.storage.sql
    .exec("SELECT bytes FROM base ORDER BY part")
    .toArray()
    .map((row) => new Uint8Array(row.bytes as ArrayBuffer));
  const base = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
  parts.reduce((offset, part) => {
    base.set(part, offset);
    return offset + part.byteLength;
  }, 0);
  const doc = new Y.Doc();
  if (parts.length) Y.applyUpdate(doc, base);
  for (const row of state.storage.sql.exec("SELECT bytes FROM updates ORDER BY seq").toArray())
    Y.applyUpdate(doc, new Uint8Array(row.bytes as ArrayBuffer));
  return doc;
}

const hasText = (doc: Y.Doc, text: string) =>
  doc.getXmlFragment("document").toString().includes(text);

const replace = (pageId: string, blocks: unknown[], actorId?: string) =>
  stubFor(pageId).fetch("https://do/replace", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pageId, blocks, actorId }),
  });

const lastEditedBy = async (pageId: string) =>
  (
    await env.DB.prepare("SELECT last_edited_by FROM pages WHERE id = ?")
      .bind(pageId)
      .first<{ last_edited_by: string | null }>()
  )?.last_edited_by ?? null;

const restoredBlocks = [
  {
    id: "restored-paragraph",
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: "restored", styles: {} }],
    children: [],
  },
];

const seededBlocks = [
  {
    id: "seed-heading",
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: "Seeded title", styles: {} }],
    children: [],
  },
  {
    id: "seed-todo",
    type: "checkListItem",
    props: { checked: false },
    content: [{ type: "text", text: "Seeded body", styles: {} }],
    children: [],
  },
];

describe("PageDocument durable object", () => {
  beforeAll(async () => {
    await prepareSchema();
    for (const [id, title] of [
      ["page-sync", "Sync"],
      ["page-readonly", "Read only"],
      ["page-trashed", "Trashed"],
      ["page-restore", "Restore"],
    ])
      await env.DB.prepare(
        "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES (?, ?, 'ws-a', '2026-01-01')",
      )
        .bind(id, title)
        .run();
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

  it("locks open editors while the page is in Trash, and hands them back on restore", async () => {
    const socket = await connect("page-trashed", "edit");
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
    await stubFor("page-trashed").fetch("https://do/archived", {
      method: "POST",
      body: JSON.stringify({ archived: true }),
      headers: { "content-type": "application/json" },
    });

    const doc = new Y.Doc();
    appendParagraph(doc, "typed after trashing");
    socket.send(syncUpdate(doc));

    const reason = await Promise.race([
      denied,
      new Promise<string>((r) => setTimeout(() => r("timeout"), 4000)),
    ]);
    expect(reason).toContain("Trash");

    // Restoring hands the tab back: the socket closes so it reconnects with its own role.
    const closed = new Promise<number>((resolve) =>
      socket.addEventListener("close", (event) => resolve(event.code)),
    );
    await stubFor("page-trashed").fetch("https://do/archived", {
      method: "POST",
      body: JSON.stringify({ archived: false }),
      headers: { "content-type": "application/json" },
    });
    expect(
      await Promise.race([closed, new Promise<number>((r) => setTimeout(() => r(-1), 4000))]),
    ).toBe(1012);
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

  it("keeps the previous session's page as a version before saving new edits", async () => {
    await seedPage("page-session", JSON.stringify(seededBlocks));
    await env.DB.prepare(
      "UPDATE pages SET last_edited_by = 'user-earlier', title = 'Before' WHERE id = 'page-session'",
    ).run();
    const versions = () =>
      env.DB.prepare(
        "SELECT snapshot_json, created_at, created_by, title, reason FROM page_versions WHERE page_id = 'page-session'",
      ).all<{
        snapshot_json: string;
        created_at: string;
        created_by: string | null;
        title: string;
        reason: string;
      }>();

    const client = await openClient("page-session", "edit");
    appendToGroup(client.doc, "first edit of the new session");
    const saved = await waitFor(async () =>
      ((await documentRow("page-session"))?.plain_text ?? "").includes("first edit"),
    );
    expect(saved).toBe(true);
    const { results } = await versions();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      created_at: "2026-01-01",
      created_by: "user-earlier",
      title: "Before",
      reason: "interval",
    });
    expect(results[0]!.snapshot_json).toContain("Seeded body");
    expect(results[0]!.snapshot_json).not.toContain("first edit");

    appendToGroup(client.doc, "second edit moments later");
    await forceSnapshot("page-session");
    expect((await versions()).results).toHaveLength(1);
    client.close();
  });

  it("indexes inline date reminders on save, keeping sent_at until the time changes", async () => {
    await seedPage("page-reminders", "[]");
    const replace = (reminder: string | null) =>
      stubFor("page-reminders").fetch("https://do/replace", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pageId: "page-reminders",
          blocks: [
            {
              id: "rb",
              type: "paragraph",
              props: {},
              content: reminder
                ? [
                    {
                      type: "mention",
                      props: {
                        kind: "date",
                        date: "2026-10-01",
                        reminder,
                        remindUser: "user-edit",
                      },
                    },
                  ]
                : [{ type: "text", text: "no reminder", styles: {} }],
              children: [],
            },
          ],
        }),
      });
    const reminderRows = () =>
      env.DB.prepare(
        "SELECT user_id, remind_at, workspace_id, sent_at FROM page_reminders WHERE page_id = 'page-reminders'",
      ).all<{ user_id: string; remind_at: string; workspace_id: string; sent_at: string | null }>();

    expect((await replace("2026-10-01T09:00:00.000Z")).ok).toBe(true);
    let { results } = await reminderRows();
    expect(results).toEqual([
      {
        user_id: "user-edit",
        remind_at: "2026-10-01T09:00:00.000Z",
        workspace_id: "ws-a",
        sent_at: null,
      },
    ]);

    await env.DB.prepare("UPDATE page_reminders SET sent_at = '2026-10-01T09:05:00.000Z'").run();
    await replace("2026-10-01T09:00:00.000Z");
    expect((await reminderRows()).results[0]!.sent_at).toBe("2026-10-01T09:05:00.000Z");

    await replace("2026-10-01T15:00:00.000Z");
    results = (await reminderRows()).results;
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ remind_at: "2026-10-01T15:00:00.000Z", sent_at: null });

    await replace(null);
    expect((await reminderRows()).results).toHaveLength(0);
  });

  it("keeps its own SQLite log and compacts it", async () => {
    const stub = stubFor("page-sync");
    await runInDurableObject(stub, async (_instance: unknown, state: DurableObjectState) => {
      const base = state.storage.sql.exec("SELECT COUNT(*) AS n FROM base").toArray();
      const rows = state.storage.sql.exec("SELECT COUNT(*) AS n FROM updates").toArray();
      expect(Number(base[0]!.n) + Number(rows[0]!.n)).toBeGreaterThan(0);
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

describe("PageDocument hydration", () => {
  beforeAll(prepareSchema);

  it("keeps content that only existed in page_documents after the first editing session", async () => {
    await seedPage("page-hydrate", JSON.stringify(seededBlocks));

    const first = await openClient("page-hydrate", "edit");
    expect(plain(first.doc)).toContain("Seeded title");
    appendToGroup(first.doc, "typed on first open");
    const written = await waitFor(
      async () =>
        !!(await documentRow("page-hydrate"))?.plain_text?.includes("typed on first open"),
    );
    expect(written).toBe(true);
    first.close();
    await sleep(200);
    await evict("page-hydrate");

    const second = await openClient("page-hydrate", "edit");
    expect(plain(second.doc)).toContain("Seeded title");
    expect(plain(second.doc)).toContain("typed on first open");
    second.close();
    await sleep(200);

    await forceSnapshot("page-hydrate");
    const row = await documentRow("page-hydrate");
    expect(row?.plain_text).toContain("Seeded title");
    expect(row?.plain_text).toContain("typed on first open");
  });

  it("persists the hydrated base even when nobody edits", async () => {
    await seedPage("page-hydrate-idle", JSON.stringify(seededBlocks));
    const viewer = await openClient("page-hydrate-idle", "view");
    expect(plain(viewer.doc)).toContain("Seeded title");
    viewer.close();
    await sleep(200);
    await runInDurableObject(
      stubFor("page-hydrate-idle"),
      async (_i: unknown, state: DurableObjectState) => {
        expect(plain(storedDoc(state))).toContain("Seeded title");
      },
    );
  });

  it("serves the same hydrated lineage to concurrent first connections", async () => {
    await seedPage("page-hydrate-race", JSON.stringify(seededBlocks));
    const [a, b] = await Promise.all([
      openClient("page-hydrate-race", "edit"),
      openClient("page-hydrate-race", "edit"),
    ]);
    const merged = new Y.Doc();
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(b.doc));
    const titles = yDocToBlocks(merged).filter((block) => block.id === "seed-heading");
    expect(titles).toHaveLength(1);
    a.close();
    b.close();
  });

  it("serves an empty page with its first block already in place", async () => {
    await seedPage("page-empty", "[]");
    const [a, b] = await Promise.all([
      openClient("page-empty", "edit"),
      openClient("page-empty", "edit"),
    ]);
    for (const client of [a, b]) {
      expect(client.doc.getXmlFragment("document").length).toBe(1);
      expect(yDocToBlocks(client.doc)).toHaveLength(1);
    }
    expect(yDocToBlocks(a.doc)[0]!.id).toBe(yDocToBlocks(b.doc)[0]!.id);
    a.close();
    b.close();
  });

  it("keeps typed props when hydrating from a snapshot", async () => {
    await seedPage("page-hydrate-props", JSON.stringify(seededBlocks));
    const client = await openClient("page-hydrate-props", "view");
    const [heading, todo] = yDocToBlocks(client.doc);
    expect(heading!.props.level).toBe(2);
    expect(todo!.props.checked).toBe(false);
    const group = client.doc.getXmlFragment("document").get(0) as Y.XmlElement;
    const todoContent = (group.get(1) as Y.XmlElement).get(0) as Y.XmlElement;
    expect(todoContent.getAttribute("checked")).toBe(false);
    client.close();
  });

  it("never replaces D1 content with a blank document when hydration fails", async () => {
    const corrupt = '[{"id":"x","type":"paragraph","content":[{"type":"text","text":"Keep me"';
    await seedPage("page-hydrate-corrupt", corrupt);

    const response = await upgrade("page-hydrate-corrupt", "edit");
    if (response.webSocket) {
      response.webSocket.accept();
      const doc = new Y.Doc();
      appendParagraph(doc, "blank overwrite");
      response.webSocket.send(syncUpdate(doc));
      await sleep(300);
      response.webSocket.close();
    } else expect(response.status).toBe(503);
    await sleep(200);
    await forceSnapshot("page-hydrate-corrupt").catch(() => null);
    await runDurableObjectAlarm(stubFor("page-hydrate-corrupt")).catch(() => null);

    const row = await documentRow("page-hydrate-corrupt");
    expect(row?.snapshot_json).toBe(corrupt);
  });

  it("recovers a legacy log that lost its hydrated base", async () => {
    const base = blocksToYDoc(seededBlocks);
    const client = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(base));
    appendToGroup(client, "legacy trailing edit");
    const delta = Y.encodeStateAsUpdate(client, Y.encodeStateVector(base));
    await seedPage("page-legacy", JSON.stringify(seededBlocks), Y.encodeStateAsUpdate(client));
    await runInDurableObject(
      stubFor("page-legacy"),
      async (_i: unknown, state: DurableObjectState) => {
        state.storage.sql.exec(
          "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, 'someone')",
          delta.buffer as ArrayBuffer,
          new Date().toISOString(),
        );
        await state.storage.put("pageId", "page-legacy");
      },
    );

    const reader = await openClient("page-legacy", "view");
    const blocks = yDocToBlocks(reader.doc);
    expect(blocks[0]!.id).toBe("seed-heading");
    expect(plain(reader.doc)).toContain("Seeded body");
    expect(plain(reader.doc)).toContain("legacy trailing edit");
    reader.close();
  });

  it("merges a stray filler group left by a blank legacy load instead of adding a leading block", async () => {
    const base = blocksToYDoc(seededBlocks);
    const filler = new Y.Doc();
    filler.getXmlFragment("document").insert(0, [new Y.XmlElement("blockGroup")]);
    (filler.getXmlFragment("document").get(0) as Y.XmlElement).insert(0, [
      (() => {
        const container = new Y.XmlElement("blockContainer");
        container.setAttribute("id", "filler");
        container.insert(0, [new Y.XmlElement("paragraph")]);
        return container;
      })(),
    ]);
    await seedPage("page-legacy-filler", JSON.stringify(seededBlocks), Y.encodeStateAsUpdate(base));
    await runInDurableObject(
      stubFor("page-legacy-filler"),
      async (_i: unknown, state: DurableObjectState) => {
        state.storage.sql.exec(
          "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, 'someone')",
          Y.encodeStateAsUpdate(filler).buffer as ArrayBuffer,
          new Date().toISOString(),
        );
        await state.storage.put("pageId", "page-legacy-filler");
      },
    );

    const reader = await openClient("page-legacy-filler", "view");
    const fragment = reader.doc.getXmlFragment("document");
    expect(fragment.length).toBe(1);
    const blocks = yDocToBlocks(reader.doc);
    expect(blocks.map((block) => block.id)).toEqual(["seed-heading", "seed-todo"]);
    reader.close();
  });

  it("refuses to write a blank snapshot over D1 content the document never contained", async () => {
    await seedPage("page-guard", JSON.stringify(seededBlocks));
    const filler = blocksToYDoc([]);
    await runInDurableObject(
      stubFor("page-guard"),
      async (_i: unknown, state: DurableObjectState) => {
        state.storage.sql.exec(
          "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, NULL)",
          Y.encodeStateAsUpdate(filler).buffer as ArrayBuffer,
          new Date().toISOString(),
        );
        await state.storage.put("pageId", "page-guard");
        await state.storage.put("seeded", true);
      },
    );
    await forceSnapshot("page-guard");
    const row = await documentRow("page-guard");
    expect(row?.snapshot_json).toContain("Seeded title");
  });

  it("keeps restored content across an eviction", async () => {
    await seedPage("page-replace", JSON.stringify(seededBlocks));
    const editor = await openClient("page-replace", "edit");
    const response = await stubFor("page-replace").fetch("https://do/replace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pageId: "page-replace",
        blocks: [
          {
            id: "restored-todo",
            type: "checkListItem",
            props: { checked: false },
            content: [{ type: "text", text: "restored", styles: {} }],
            children: [],
          },
        ],
      }),
    });
    expect(response.ok).toBe(true);
    const replaced = await waitFor(async () => editor.events.includes("document_replaced"));
    expect(replaced).toBe(true);
    editor.close();
    await sleep(200);
    await evict("page-replace");

    const reader = await openClient("page-replace", "view");
    const blocks = yDocToBlocks(reader.doc);
    expect(blocks.map((block) => block.id)).toEqual(["restored-todo"]);
    expect(blocks[0]!.props.checked).toBe(false);
    reader.close();
  });
});

describe("PageDocument access control", () => {
  beforeAll(prepareSchema);

  it("ignores document state a viewer pushes through sync step 2", async () => {
    await seedPage("page-viewer-step2", JSON.stringify(seededBlocks));
    const local = new Y.Doc();
    appendParagraph(local, "smuggled by a viewer");
    const viewer = await openClient("page-viewer-step2", "view", { doc: local });
    await sleep(300);
    viewer.close();

    const editor = await openClient("page-viewer-step2", "edit");
    expect(plain(editor.doc)).not.toContain("smuggled by a viewer");
    editor.close();
    await sleep(200);
    await forceSnapshot("page-viewer-step2");
    expect((await documentRow("page-viewer-step2"))?.plain_text ?? "").not.toContain("smuggled");
  });

  it("does not relay client custom events, so nobody can spoof server events", async () => {
    await seedPage("page-events", JSON.stringify(seededBlocks));
    const attacker = await openClient("page-events", "view");
    const victim = await openClient("page-events", "edit");
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_CUSTOM);
    encoding.writeVarString(encoder, "document_replaced");
    attacker.socket.send(encoding.toUint8Array(encoder));
    await sleep(300);
    expect(victim.events).not.toContain("document_replaced");

    await stubFor("page-events").fetch("https://do/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "comments_changed" }),
    });
    expect(await waitFor(async () => victim.events.includes("comments_changed"))).toBe(true);
    attacker.close();
    victim.close();
  });

  it("relays an editor's sync step 2 to other connected clients", async () => {
    await seedPage("page-step2-relay", JSON.stringify(seededBlocks));
    const watcher = await openClient("page-step2-relay", "view");
    const offline = new Y.Doc();
    Y.applyUpdate(offline, Y.encodeStateAsUpdate(watcher.doc));
    appendToGroup(offline, "offline edit");
    const editor = await openClient("page-step2-relay", "edit", { doc: offline });
    expect(await waitFor(async () => plain(watcher.doc).includes("offline edit"), 3000)).toBe(true);
    watcher.close();
    editor.close();
  });

  it.each([
    ["first", 0],
    ["second", 1],
  ])(
    "credits the editor who actually sent the last update when they connected %s",
    async (_, writer) => {
      const pageId = `page-last-editor-${writer}`;
      await seedPage(pageId, JSON.stringify(seededBlocks));
      const clients = [
        await openClient(pageId, "edit", { userId: "editor-0" }),
        await openClient(pageId, "edit", { userId: "editor-1" }),
      ];
      appendToGroup(clients[writer]!.doc, "active change");
      await waitFor(async () => plain(clients[1 - writer]!.doc).includes("active change"), 3000);
      await forceSnapshot(pageId);
      const row = await env.DB.prepare("SELECT last_edited_by FROM pages WHERE id = ?")
        .bind(pageId)
        .first<{ last_edited_by: string | null }>();
      expect(row?.last_edited_by).toBe(`editor-${writer}`);
      for (const client of clients) client.close();
    },
  );
});

describe("PageDocument large documents", () => {
  beforeAll(prepareSchema);

  it("keeps relaying and persisting edits once the state outgrows a storage row", async () => {
    await seedPage("page-large", JSON.stringify(seededBlocks));
    const writer = await openClient("page-large", "edit", { userId: "writer" });
    const reader = await openClient("page-large", "edit", { userId: "reader" });
    const filler = "x".repeat(450_000);
    for (let i = 0; i < 6; i++) {
      appendToGroup(writer.doc, `big-${i}-${filler}`);
      expect(await waitFor(async () => hasText(reader.doc, `big-${i}-`))).toBe(true);
    }
    appendToGroup(writer.doc, "small-after");
    expect(await waitFor(async () => hasText(reader.doc, "small-after"))).toBe(true);
    // A small edit right after a big one is held briefly, then logged (see PERSIST_COALESCE_MS).
    expect(
      await waitFor(() =>
        runInDurableObject(stubFor("page-large"), (_i: unknown, state: DurableObjectState) =>
          hasText(storedDoc(state), "small-after"),
        ),
      ),
    ).toBe(true);

    await runInDurableObject(
      stubFor("page-large"),
      async (_i: unknown, state: DurableObjectState) => {
        const parts = state.storage.sql.exec("SELECT COUNT(*) AS n FROM base").toArray();
        expect(Number(parts[0]!.n)).toBeGreaterThan(1);
        expect(hasText(storedDoc(state), "small-after")).toBe(true);
        expect(await state.storage.getAlarm()).not.toBeNull();
      },
    );
    writer.close();
    reader.close();
    await sleep(300);
    await evict("page-large");

    const again = await openClient("page-large", "view");
    expect(hasText(again.doc, "big-5-")).toBe(true);
    expect(hasText(again.doc, "small-after")).toBe(true);
    again.close();
  }, 20_000);

  it("opens a legacy log whose merged state no longer fits in one storage row", async () => {
    const base = blocksToYDoc(seededBlocks);
    const client = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(base));
    const deltas: Uint8Array[] = [];
    client.on("update", (update: Uint8Array) => deltas.push(update));
    for (let i = 0; i < 5; i++) appendToGroup(client, `legacy-${i}-${"y".repeat(500_000)}`);
    await seedPage("page-legacy-large", JSON.stringify(seededBlocks), Y.encodeStateAsUpdate(base));
    await runInDurableObject(
      stubFor("page-legacy-large"),
      async (_i: unknown, state: DurableObjectState) => {
        for (const delta of deltas)
          state.storage.sql.exec(
            "INSERT INTO updates (bytes, ts, user_id) VALUES (?, ?, 'someone')",
            delta.buffer as ArrayBuffer,
            new Date().toISOString(),
          );
        await state.storage.put("pageId", "page-legacy-large");
      },
    );

    const response = await upgrade("page-legacy-large", "view");
    expect(response.status).toBe(101);
    response.webSocket?.accept();
    response.webSocket?.close();
    await runInDurableObject(
      stubFor("page-legacy-large"),
      async (_i: unknown, state: DurableObjectState) => {
        expect(await state.storage.get("seeded")).toBe(true);
        const stored = storedDoc(state);
        expect(plain(stored)).toContain("Seeded title");
        expect(hasText(stored, "legacy-4-")).toBe(true);
      },
    );
  });
});

describe("PageDocument attribution", () => {
  beforeAll(prepareSchema);

  it("credits a restore to the person who ran it, not whoever typed last", async () => {
    const pageId = "page-credit-restore";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const alice = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(alice.doc, "alice typed");
    await waitFor(async () => !!(await documentRow(pageId))?.plain_text?.includes("alice typed"));
    alice.close();
    await sleep(300);

    expect((await replace(pageId, restoredBlocks, "bob")).ok).toBe(true);
    expect(await lastEditedBy(pageId)).toBe("bob");
    await runInDurableObject(stubFor(pageId), async (_i: unknown, state: DurableObjectState) => {
      const credited = state.storage.sql
        .exec("SELECT user_id FROM updates WHERE user_id IS NOT NULL")
        .toArray();
      expect(credited).toEqual([]);
    });
  });

  it("credits the restorer while another editor still has the page open", async () => {
    const pageId = "page-credit-open";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const alice = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(alice.doc, "alice typed");
    await waitFor(async () => !!(await documentRow(pageId))?.plain_text?.includes("alice typed"));
    expect((await replace(pageId, restoredBlocks, "bob")).ok).toBe(true);
    expect(await lastEditedBy(pageId)).toBe("bob");
    alice.close();
  });

  it("leaves an existing credit alone when a server write names nobody", async () => {
    const pageId = "page-credit-anonymous";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const alice = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(alice.doc, "alice typed");
    await waitFor(async () => !!(await documentRow(pageId))?.plain_text?.includes("alice typed"));
    alice.close();
    await sleep(300);
    await env.DB.prepare("UPDATE pages SET last_edited_by = 'bob' WHERE id = ?").bind(pageId).run();

    expect((await replace(pageId, restoredBlocks)).ok).toBe(true);
    expect(await lastEditedBy(pageId)).toBe("bob");
  });
});

describe("PageDocument file claims", () => {
  beforeAll(prepareSchema);

  it("hands the file index the user who placed a file on the page", async () => {
    const pageId = "page-claims";
    const fileId = "01JAAAAAAAAAAAAAAAAAAAAAAA";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const editor = await openClient(pageId, "edit", { userId: "alice" });
    const sent: any[] = [];
    await runInDurableObject(stubFor(pageId), async (instance: unknown) => {
      const target = instance as { env: Record<string, unknown> };
      target.env = Object.assign(Object.create(target.env), {
        JOBS: { send: async (body: unknown) => void sent.push(body) },
      });
    });
    editor.doc.transact(() => {
      const group = editor.doc.getXmlFragment("document").get(0) as Y.XmlElement;
      const container = new Y.XmlElement("blockContainer");
      container.setAttribute("id", "img");
      const image = new Y.XmlElement("image");
      image.setAttribute("url", `/api/files/${fileId}`);
      container.insert(0, [image]);
      group.insert(group.length, [container]);
    });
    appendToGroup(editor.doc, "no files here");
    const claimed = async () =>
      runInDurableObject(stubFor(pageId), async (_i: unknown, state: DurableObjectState) =>
        state.storage.sql.exec("SELECT file_id, user_id FROM file_claims").toArray(),
      );
    expect(await waitFor(async () => (await claimed()).length > 0)).toBe(true);
    expect(await claimed()).toEqual([{ file_id: fileId, user_id: "alice" }]);

    await forceSnapshot(pageId);
    expect(sent).toContainEqual({
      type: "sync_file_refs",
      pageId,
      claims: [{ userId: "alice", fileIds: [fileId] }],
    });
    expect(await claimed()).toEqual([]);
    editor.close();
  });
});

describe("PageDocument workspace status", () => {
  beforeAll(prepareSchema);

  const setStatus = (id: string, status: string) =>
    env.DB.prepare("UPDATE workspace SET status = ? WHERE id = ?").bind(status, id).run();

  it("refuses to open a page whose workspace is suspended", async () => {
    await seedPage("page-off-open", JSON.stringify(seededBlocks), null, "ws-off");
    const response = await upgrade("page-off-open", "edit");
    expect(response.status).toBe(404);
    expect(response.webSocket).toBeNull();
  });

  it("refuses to open a page that has no workspace", async () => {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES ('page-orphan', 'Orphan', NULL, '2026-01-01')",
    ).run();
    expect((await upgrade("page-orphan", "edit")).status).toBe(404);
  });

  it("does not replace or hydrate a page of a suspended workspace", async () => {
    await seedPage("page-off-replace", JSON.stringify(seededBlocks), null, "ws-off");
    const response = await replace("page-off-replace", restoredBlocks, "bob");
    expect(response.status).toBe(404);
    expect((await documentRow("page-off-replace"))?.snapshot_json).toContain("Seeded title");
    expect((await forceSnapshot("page-off-replace")).status).toBe(404);
  });

  it("stops writing and drops sockets once the workspace is suspended mid-session", async () => {
    await seedPage("page-off-live", JSON.stringify(seededBlocks));
    const editor = await openClient("page-off-live", "edit", { userId: "alice" });
    let closedByServer = false;
    editor.socket.addEventListener("close", () => {
      closedByServer = true;
    });
    appendToGroup(editor.doc, "typed while active");
    expect(
      await waitFor(
        async () => !!(await documentRow("page-off-live"))?.plain_text?.includes("typed while"),
      ),
    ).toBe(true);

    await setStatus("ws-a", "suspended");
    try {
      appendToGroup(editor.doc, "typed after suspension");
      await sleep(300);
      await forceSnapshot("page-off-live");
      await runDurableObjectAlarm(stubFor("page-off-live")).catch(() => null);
      const row = await documentRow("page-off-live");
      expect(row?.plain_text).toContain("typed while active");
      expect(row?.plain_text ?? "").not.toContain("typed after suspension");
      expect(await waitFor(async () => closedByServer, 3000)).toBe(true);
    } finally {
      await setStatus("ws-a", "active");
    }
  }, 20000);
});

describe("PageDocument membership", () => {
  beforeAll(prepareSchema);

  it("closes a live socket once its member has been removed from the workspace", async () => {
    await seedPage("page-member-live", JSON.stringify(seededBlocks));
    await env.DB.prepare(
      "INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, status) VALUES ('ws-a', 'mallory', 'active')",
    ).run();
    const editor = await openClient("page-member-live", "edit", { userId: "mallory" });
    let closeCode = 0;
    editor.socket.addEventListener("close", (event) => {
      closeCode = event.code;
    });
    appendToGroup(editor.doc, "while a member");
    await sleep(200);
    expect(closeCode).toBe(0);

    await env.DB.prepare(
      "UPDATE workspace_members SET status = 'removed' WHERE user_id = 'mallory'",
    ).run();
    await runInDurableObject(stubFor("page-member-live"), async (_instance, state) => {
      for (const socket of state.getWebSockets())
        socket.serializeAttachment({ ...socket.deserializeAttachment(), memberCheckedAt: 0 });
    });
    appendToGroup(editor.doc, "after removal");
    expect(await waitFor(async () => closeCode === 4403, 3000)).toBe(true);
    expect((await documentRow("page-member-live"))?.plain_text ?? "").not.toContain(
      "after removal",
    );
  }, 20000);
});

type Internals = {
  doc: Y.Doc | null;
  awareness: { clientID: number; getLocalState(): unknown; getStates(): Map<number, unknown> };
};

const ownedClients = (state: DurableObjectState, userId: string) =>
  state
    .getWebSockets()
    .map((socket) => socket.deserializeAttachment() as { userId: string; clients?: number[] })
    .find((attachment) => attachment.userId === userId)?.clients;

describe("PageDocument presence", () => {
  beforeAll(prepareSchema);

  it("relays presence after hibernation without loading the document or publishing its own", async () => {
    const pageId = "page-presence";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const alice = await openClient(pageId, "edit", { userId: "alice" });
    const bob = await openClient(pageId, "view", { userId: "bob" });
    await evict(pageId);

    const id = alice.doc.clientID;
    alice.socket.send(presenceMessage(id, 1, { user: { name: "Alice" } }));
    expect(await waitFor(async () => bob.presence.some((p) => p.clientID === id))).toBe(true);
    await runInDurableObject(stubFor(pageId), async (instance: unknown, state) => {
      const target = instance as Internals;
      expect(target.doc).toBeNull();
      expect(target.awareness.getLocalState()).toBeNull();
      expect([...target.awareness.getStates().keys()]).toEqual([id]);
      expect(ownedClients(state, "alice")).toEqual([id]);
    });

    alice.socket.send(presenceMessage(id, 2, { user: { name: "Alice" }, cursor: 3 }));
    expect(await waitFor(async () => bob.presence.some((p) => p.clock === 2))).toBe(true);
    await runInDurableObject(stubFor(pageId), async (_instance: unknown, state) => {
      expect(ownedClients(state, "alice")).toEqual([id]);
    });
    expect(bob.presence.every((p) => p.clientID === id)).toBe(true);

    alice.close();
    expect(
      await waitFor(async () => bob.presence.some((p) => p.clientID === id && p.state === null)),
    ).toBe(true);
    bob.close();
  });

  it("forgets a client id its socket marks as gone", async () => {
    const pageId = "page-presence-leave";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const alice = await openClient(pageId, "edit", { userId: "alice" });
    const bob = await openClient(pageId, "edit", { userId: "bob" });
    const id = alice.doc.clientID;
    alice.socket.send(presenceMessage(id, 1, { user: { name: "Alice" } }));
    alice.socket.send(presenceMessage(id, 2, null));
    expect(await waitFor(async () => bob.presence.some((p) => p.state === null))).toBe(true);
    await runInDurableObject(stubFor(pageId), async (instance: unknown, state) => {
      expect((instance as Internals).awareness.getStates().size).toBe(0);
      expect(ownedClients(state, "alice")).toEqual([]);
    });
    alice.close();
    bob.close();
  });
});

describe("PageDocument derived writes", () => {
  beforeAll(prepareSchema);

  it("rewrites the block index and requeues search only when what they read changed", async () => {
    const pageId = "page-derived";
    const fileId = "01JBBBBBBBBBBBBBBBBBBBBBBB";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const editor = await openClient(pageId, "edit", { userId: "alice" });
    const sent: { type: string }[] = [];
    await runInDurableObject(stubFor(pageId), async (instance: unknown) => {
      const target = instance as { env: Record<string, unknown> };
      target.env = Object.assign(Object.create(target.env), {
        JOBS: { send: async (body: { type: string }) => void sent.push(body) },
      });
    });
    const indexJobs = () => sent.filter((job) => job.type === "index_page").length;
    const blockIds = async () =>
      (
        await env.DB.prepare("SELECT block_id FROM page_block_index WHERE page_id = ?")
          .bind(pageId)
          .all<{ block_id: string }>()
      ).results.map((row) => row.block_id);
    const plantSentinel = () =>
      env.DB.prepare(
        "INSERT OR REPLACE INTO page_block_index (page_id, block_id, block_type) VALUES (?, 'sentinel', 'x')",
      )
        .bind(pageId)
        .run();
    const indexed = async (count: number, text: string) =>
      (await waitFor(async () => indexJobs() >= count)) &&
      indexJobs() === count &&
      !!(await documentRow(pageId))?.plain_text?.includes(text);

    await plantSentinel();
    appendToGroup(editor.doc, "first words");
    expect(await indexed(1, "first words")).toBe(true);
    expect(await blockIds()).not.toContain("sentinel");

    await plantSentinel();
    await forceSnapshot(pageId);
    expect(indexJobs()).toBe(1);
    expect(await blockIds()).toContain("sentinel");

    appendToGroup(editor.doc, "more words");
    expect(await indexed(2, "more words")).toBe(true);
    expect(await blockIds()).toContain("sentinel");

    editor.doc.transact(() => {
      const group = editor.doc.getXmlFragment("document").get(0) as Y.XmlElement;
      const container = new Y.XmlElement("blockContainer");
      container.setAttribute("id", "derived-img");
      const image = new Y.XmlElement("image");
      image.setAttribute("url", `/api/files/${fileId}`);
      container.insert(0, [image]);
      group.insert(group.length, [container]);
    });
    expect(await indexed(3, fileId)).toBe(true);
    const ids = await blockIds();
    expect(ids).toContain("derived-img");
    expect(ids).not.toContain("sentinel");

    const before = await env.DB.prepare("SELECT updated_at FROM page_documents WHERE page_id = ?")
      .bind(pageId)
      .first<{ updated_at: string }>();
    await sleep(50);
    editor.close();
    await sleep(300);
    const after = await env.DB.prepare("SELECT updated_at FROM page_documents WHERE page_id = ?")
      .bind(pageId)
      .first<{ updated_at: string }>();
    expect(after?.updated_at).toBe(before?.updated_at);
    expect(indexJobs()).toBe(3);
  }, 20_000);
});

describe("PageDocument snapshot debounce", () => {
  beforeAll(prepareSchema);

  type Internals = { dirty: boolean; lastEditAt: number; dirtySince: number };
  const internals = (pageId: string, fn: (i: Internals, state: DurableObjectState) => unknown) =>
    runInDurableObject(stubFor(pageId), async (instance: unknown, state: DurableObjectState) =>
      fn(instance as Internals, state),
    );

  it("writes to D1 after a pause in edits, but never later than the cap", async () => {
    const pageId = "page-debounce";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const editor = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(editor.doc, "typed once");
    expect(await waitFor(async () => !!(await internals(pageId, (i) => i.dirty)))).toBe(true);

    await internals(pageId, (i) => {
      i.lastEditAt = Date.now();
    });
    expect(await runDurableObjectAlarm(stubFor(pageId))).toBe(true);
    expect((await documentRow(pageId))?.plain_text ?? "").not.toContain("typed once");
    await internals(pageId, async (i, state) => {
      expect(i.dirty).toBe(true);
      expect(await state.storage.getAlarm()).not.toBeNull();
      i.lastEditAt = Date.now();
      i.dirtySince = Date.now() - 21_000;
    });
    expect(await runDurableObjectAlarm(stubFor(pageId))).toBe(true);
    expect((await documentRow(pageId))?.plain_text).toContain("typed once");

    await internals(pageId, (i, state) => {
      expect(i.dirty).toBe(false);
      const log = state.storage.sql.exec("SELECT COUNT(*) AS n FROM updates").toArray();
      expect(Number(log[0]!.n)).toBe(0);
      expect(hasText(storedDoc(state), "typed once")).toBe(true);
    });
    editor.close();
  });

  it("drops the pending snapshot alarm once the last editor leaves and the snapshot is written", async () => {
    const pageId = "page-close-alarm";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const editor = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(editor.doc, "typed then left");
    expect(await waitFor(async () => !!(await internals(pageId, (i) => i.dirty)))).toBe(true);
    expect(
      await internals(pageId, async (_i, state) => (await state.storage.getAlarm()) !== null),
    ).toBe(true);
    editor.close();
    expect(
      await waitFor(async () =>
        ((await documentRow(pageId))?.plain_text ?? "").includes("typed then left"),
      ),
    ).toBe(true);
    expect(
      await waitFor(
        async () =>
          (await internals(pageId, async (_i, state) => await state.storage.getAlarm())) === null,
      ),
    ).toBe(true);
  });
});

describe("PageDocument first line and discard check", () => {
  beforeAll(prepareSchema);

  const pageRow = (pageId: string) =>
    env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES (?, '', 'ws-a', '2026-01-01')",
    )
      .bind(pageId)
      .run();

  const check = (pageId: string, creatorId = "user-edit") =>
    stubFor(pageId)
      .fetch("https://do/discard-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pageId, creatorId }),
      })
      .then((r) => r.json() as Promise<{ ok: boolean; reason?: string }>);

  const reopen = (pageId: string) =>
    stubFor(pageId).fetch("https://do/archived", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ archived: false }),
    });

  it("keeps the body's first line on the page row with every snapshot", async () => {
    await pageRow("page-first-line");
    const client = await openClient("page-first-line", "edit");
    appendToGroup(client.doc, "");
    appendToGroup(client.doc, "Notes from Tuesday's call");
    appendToGroup(client.doc, "second line");
    await forceSnapshot("page-first-line");
    const row = await env.DB.prepare("SELECT first_line FROM pages WHERE id = ?")
      .bind("page-first-line")
      .first<{ first_line: string }>();
    expect(row?.first_line).toBe("Notes from Tuesday's call");
    client.close();
  });

  it("says yes for a page whose body was never used, and closes it to writes at once", async () => {
    await pageRow("page-unused");
    const client = await openClient("page-unused", "edit");
    expect(await check("page-unused")).toEqual({ ok: true });
    // Anything typed after the answer is refused, so nothing can land in a discarded page.
    appendToGroup(client.doc, "too late");
    expect(await waitFor(async () => client.denied.length > 0)).toBe(true);
    expect(client.denied[0]).toContain("Trash");
    await runInDurableObject(
      stubFor("page-unused"),
      async (_i: unknown, state: DurableObjectState) => {
        expect(hasText(storedDoc(state), "too late")).toBe(false);
      },
    );
    client.close();
    await reopen("page-unused");
  });

  it("says yes for a page nobody has opened yet (loaded from D1, still blank)", async () => {
    await pageRow("page-never-opened");
    await env.DB.prepare(
      "INSERT OR REPLACE INTO page_documents (page_id, snapshot_json, plain_text, snapshot_version, updated_at) VALUES (?, '[]', '', '0', '2026-01-01')",
    )
      .bind("page-never-opened")
      .run();
    expect(await check("page-never-opened")).toEqual({ ok: true });
  });

  it("says no while the body has text that has not reached D1 yet", async () => {
    await pageRow("page-typing");
    const client = await openClient("page-typing", "edit");
    appendToGroup(client.doc, "just typed");
    const arrived = await waitFor(async () => {
      let seen = false;
      await runInDurableObject(stubFor("page-typing"), async (instance: unknown) => {
        const live = (instance as { doc: Y.Doc | null }).doc;
        seen = !!live && hasText(live, "just typed");
      });
      return seen;
    });
    expect(arrived).toBe(true);
    expect(await check("page-typing")).toEqual({ ok: false, reason: "body" });
    client.close();
  });

  it("says no for a body that held something once, even if it is blank now", async () => {
    await pageRow("page-cleared");
    const client = await openClient("page-cleared", "edit");
    appendToGroup(client.doc, "will be deleted");
    await forceSnapshot("page-cleared");
    client.doc.transact(() => {
      const group = client.doc.getXmlFragment("document").get(0) as Y.XmlElement;
      group.delete(group.length - 1, 1);
    });
    await sleep(200);
    expect(await check("page-cleared")).toEqual({ ok: false, reason: "body-history" });
    client.close();
  });

  it("says no for a body loaded with content from D1 (seeded by a template)", async () => {
    await seedPage("page-templated", JSON.stringify(seededBlocks));
    expect(await check("page-templated")).toEqual({ ok: false, reason: "body" });
  });

  it("says no while someone other than the creator has the page open", async () => {
    await pageRow("page-shared-open");
    const other = await openClient("page-shared-open", "edit", { userId: "someone-else" });
    expect(await check("page-shared-open", "creator")).toEqual({
      ok: false,
      reason: "open-elsewhere",
    });
    other.close();
  });

  it("does not count the creator's own open tab against the page", async () => {
    await pageRow("page-own-tab");
    const own = await openClient("page-own-tab", "edit", { userId: "creator" });
    expect(await check("page-own-tab", "creator")).toEqual({ ok: true });
    own.close();
    await reopen("page-own-tab");
  });

  it("says no once a file was placed on the page", async () => {
    await pageRow("page-file");
    await runInDurableObject(
      stubFor("page-file"),
      async (_i: unknown, state: DurableObjectState) => {
        state.storage.sql.exec(
          "CREATE TABLE IF NOT EXISTS file_claims (seq INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT, user_id TEXT, UNIQUE (file_id, user_id))",
        );
        state.storage.sql.exec(
          "INSERT INTO file_claims (file_id, user_id) VALUES ('01HZZZZZZZZZZZZZZZZZZZZZZZ', 'creator')",
        );
      },
    );
    expect(await check("page-file", "creator")).toEqual({ ok: false, reason: "files" });
  });

  it("refuses a page of a suspended workspace instead of guessing", async () => {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO pages (id, title, workspace_id, updated_at) VALUES ('page-off', '', 'ws-off', '2026-01-01')",
    ).run();
    const res = await stubFor("page-off").fetch("https://do/discard-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pageId: "page-off", creatorId: "creator" }),
    });
    expect(res.ok).toBe(false);
  });
});

describe("PageDocument update log coalescing", () => {
  beforeAll(prepareSchema);

  const logRows = (pageId: string) =>
    runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) =>
      Number(state.storage.sql.exec("SELECT COUNT(*) AS n FROM updates").toArray()[0]!.n),
    );
  const held = (pageId: string) =>
    runInDurableObject(
      stubFor(pageId),
      (instance: unknown) => (instance as { held: unknown[] }).held.length,
    );

  it("logs a burst of edits as one merged row, and relays each edit at once", async () => {
    const pageId = "page-coalesce";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const writer = await openClient(pageId, "edit", { userId: "alice" });
    const reader = await openClient(pageId, "view", { userId: "bob" });
    const words = Array.from({ length: 8 }, (_, i) => `burst word ${i}`);
    for (const word of words) appendToGroup(writer.doc, word);

    // Relayed straight away, before anything reaches the log.
    expect(await waitFor(async () => words.every((word) => hasText(reader.doc, word)), 900)).toBe(
      true,
    );
    // The first edit after a quiet spell is logged at once; the rest are held, then merged.
    expect(await held(pageId)).toBeGreaterThan(0);
    expect(await waitFor(async () => (await held(pageId)) === 0, 3000)).toBe(true);
    expect(await logRows(pageId)).toBeLessThanOrEqual(2);
    await runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) => {
      for (const word of words) expect(hasText(storedDoc(state), word)).toBe(true);
    });
    writer.close();
    reader.close();
  });

  it("numbers log rows itself, so an insert does not also rewrite sqlite_sequence", async () => {
    const pageId = "page-log-seq";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const writer = await openClient(pageId, "edit", { userId: "alice" });
    const quiet = () =>
      runInDurableObject(stubFor(pageId), (instance: unknown) => {
        (instance as { loggedAt: number }).loggedAt = 0;
      });
    const sequence = () =>
      runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) => {
        const row = state.storage.sql
          .exec("SELECT seq FROM sqlite_sequence WHERE name = 'updates'")
          .toArray()[0];
        return row ? Number(row.seq) : 0;
      });
    const seqs = () =>
      runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) =>
        state.storage.sql
          .exec("SELECT seq FROM updates ORDER BY seq")
          .toArray()
          .map((row) => Number(row.seq)),
      );

    // A few rows in an earlier session set the table's high-water mark...
    for (const word of ["one", "two", "three"]) {
      await quiet();
      appendToGroup(writer.doc, `earlier ${word}`);
      await sleep(150);
    }
    expect(await seqs()).toEqual([1, 2, 3]);
    await forceSnapshot(pageId);
    expect(await seqs()).toEqual([]);
    const highWater = await sequence();
    expect(highWater).toBe(3);
    // ...and rows after a compaction number from 1 again, under it.

    for (const word of ["second logged", "third logged"]) {
      await quiet();
      appendToGroup(writer.doc, word);
      await sleep(150);
    }
    expect(await seqs()).toEqual([1, 2]);
    expect(await sequence()).toBe(highWater);
    await runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) => {
      expect(hasText(storedDoc(state), "third logged")).toBe(true);
    });
    writer.close();
  });

  it("folds held edits into the snapshot when the last editor leaves", async () => {
    const pageId = "page-coalesce-close";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const writer = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(writer.doc, "first word");
    appendToGroup(writer.doc, "left in a hurry");
    expect(await waitFor(async () => (await held(pageId)) > 0, 2000)).toBe(true);
    writer.close();
    expect(
      await waitFor(async () =>
        ((await documentRow(pageId))?.plain_text ?? "").includes("left in a hurry"),
      ),
    ).toBe(true);
    await runInDurableObject(stubFor(pageId), (instance: unknown, state: DurableObjectState) => {
      expect((instance as { held: unknown[] }).held).toHaveLength(0);
      expect(
        Number(state.storage.sql.exec("SELECT COUNT(*) AS n FROM updates").toArray()[0]!.n),
      ).toBe(0);
      expect(hasText(storedDoc(state), "left in a hurry")).toBe(true);
    });
  });

  it("keeps a held edit when the snapshot alarm fires first", async () => {
    const pageId = "page-coalesce-alarm";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const writer = await openClient(pageId, "edit", { userId: "alice" });
    appendToGroup(writer.doc, "logged at once");
    appendToGroup(writer.doc, "held for a moment");
    expect(await waitFor(async () => (await held(pageId)) > 0, 2000)).toBe(true);
    await runInDurableObject(stubFor(pageId), (instance: unknown) => {
      const i = instance as { lastEditAt: number; dirtySince: number };
      i.lastEditAt = Date.now() - 5000;
      i.dirtySince = Date.now() - 5000;
    });
    expect(await runDurableObjectAlarm(stubFor(pageId))).toBe(true);
    expect((await documentRow(pageId))?.plain_text ?? "").toContain("held for a moment");
    await runInDurableObject(stubFor(pageId), (_i: unknown, state: DurableObjectState) => {
      expect(hasText(storedDoc(state), "held for a moment")).toBe(true);
    });
    writer.close();
  });
});

describe("PageDocument agent edits", () => {
  beforeAll(prepareSchema);

  const paragraph = (id: string, text: string) => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  });
  const ops = (pageId: string, text: string, presence: unknown) =>
    stubFor(pageId)
      .fetch("https://do/ops", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pageId,
          ops: [
            { op: "append", blocks: [paragraph(`agent-${text.length}-${text.slice(-1)}`, text)] },
          ],
          actorId: "alice",
          presence,
        }),
      })
      .then((r) => r.json() as Promise<{ applied: number; watching: boolean }>);
  const agent = { id: "ai:run-1", name: "Easel Agent", color: "#6a46ee" };
  const plainText = async (pageId: string) => (await documentRow(pageId))?.plain_text ?? "";

  it("saves an unwatched edit at once", async () => {
    const pageId = "page-agent-alone";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    expect(await ops(pageId, "written with nobody here", null)).toMatchObject({
      applied: 1,
      watching: false,
    });
    expect(await plainText(pageId)).toContain("written with nobody here");
  });

  it("saves a watched agent's paced edits once, when it takes its cursor off the page", async () => {
    const pageId = "page-agent-watched";
    await seedPage(pageId, JSON.stringify(seededBlocks));
    const watcher = await openClient(pageId, "view", { userId: "bob" });
    for (const text of ["agent step one", "agent step two", "agent step three"])
      expect(await ops(pageId, text, agent)).toMatchObject({ applied: 1, watching: true });
    // D1 waits for the end of the edit...
    expect(await plainText(pageId)).not.toContain("agent step one");
    // ...while every step reached the person watching.
    expect(await waitFor(async () => hasText(watcher.doc, "agent step three"), 2000)).toBe(true);

    await stubFor(pageId).fetch("https://do/agent-presence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: agent.id }),
    });
    const text = await plainText(pageId);
    for (const step of ["agent step one", "agent step two", "agent step three"])
      expect(text).toContain(step);
    watcher.close();
  });
});
