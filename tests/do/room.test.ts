import { env } from "cloudflare:test";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { beforeAll, describe, expect, it } from "vitest";

const MESSAGE_AWARENESS = 1;
const MESSAGE_CUSTOM = 5;
const MESSAGE_ROOM_DATA = 6;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS room_occupancy (room_id TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, workspace_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS workspace_members (workspace_id TEXT, user_id TEXT, status TEXT, PRIMARY KEY (workspace_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS bases (id TEXT PRIMARY KEY, workspace_id TEXT, deleted_at TEXT)`,
];

beforeAll(async () => {
  for (const sql of SCHEMA) await env.DB.prepare(sql).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO pages (id, workspace_id) VALUES ('dbp', 'ws-r')",
  ).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_members VALUES ('ws-r', 'u1', 'active')",
  ).run();
});

const stub = (roomId: string) => env.PAGE_DOC.get(env.PAGE_DOC.idFromName(`room:${roomId}`));

async function join(roomId: string, userId = "u1") {
  const [kind, id] = roomId.split(":");
  const res = await stub(roomId).fetch(`https://do/room?kind=${kind}&id=${id}`, {
    headers: {
      upgrade: "websocket",
      "x-easel-user": userId,
      "x-easel-role": "view",
      "x-easel-name": "T",
      "x-easel-color": "#123456",
    },
  });
  const socket = res.webSocket!;
  socket.accept();
  const inbox: { type: number; payload: unknown }[] = [];
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") return;
    const d = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
    const type = decoding.readVarUint(d);
    if (type === MESSAGE_ROOM_DATA)
      inbox.push({ type, payload: JSON.parse(decoding.readVarString(d)) });
    else if (type === MESSAGE_CUSTOM)
      inbox.push({ type, payload: [decoding.readVarString(d), decoding.readVarString(d)] });
    else inbox.push({ type, payload: null });
  });
  return { socket, inbox };
}

const occupancy = async (roomId: string) =>
  env.DB.prepare("SELECT since FROM room_occupancy WHERE room_id = ?")
    .bind(roomId)
    .first<{ since: string }>();

const publish = (roomId: string, deltas: unknown[]) =>
  stub(roomId)
    .fetch(`https://do/room-publish?room=${encodeURIComponent(roomId)}`, {
      method: "POST",
      body: JSON.stringify({ deltas }),
    })
    .then((r) => r.json<{ delivered: number }>());

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const ROOM = "db:dbp";

describe("room occupancy", () => {
  it("is written on the first join only and cleared on the last leave", async () => {
    const room = "db:occ1";
    expect(await occupancy(room)).toBeNull();
    const a = await join(room);
    const first = await occupancy(room);
    expect(first).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const b = await join(room, "u2");
    expect((await occupancy(room))?.since).toBe(first!.since);
    a.socket.close(1000, "bye");
    await settle();
    expect(await occupancy(room)).not.toBeNull();
    b.socket.close(1000, "bye");
    await settle();
    expect(await occupancy(room)).toBeNull();
  });

  it("heals a stale row when a publish finds nobody home", async () => {
    const room = "db:stale1";
    await env.DB.prepare("INSERT INTO room_occupancy (room_id, since) VALUES (?, 'then')")
      .bind(room)
      .run();
    expect(await publish(room, [{ kind: "resync" }])).toEqual({ ok: true, delivered: 0 });
    expect(await occupancy(room)).toBeNull();
  });
});

describe("room relay", () => {
  it("stamps server deltas with a rising seq and one epoch", async () => {
    const room = "db:data1";
    const a = await join(room);
    const b = await join(room, "u2");
    await publish(room, [
      { kind: "upsert", scope: "x", records: [{ id: "r1" }] },
      { kind: "delete", scope: "x", ids: ["r2"] },
    ]);
    await settle();
    for (const c of [a, b]) {
      const data = c.inbox.filter((m) => m.type === MESSAGE_ROOM_DATA).map((m) => m.payload as any);
      expect(data.map((d) => d.s)).toEqual([1, 2]);
      expect(new Set(data.map((d) => d.e)).size).toBe(1);
      expect(data[0].d.kind).toBe("upsert");
    }
    a.socket.close(1000, "bye");
    b.socket.close(1000, "bye");
  });

  it("ignores data and publish-looking messages sent by clients", async () => {
    const room = "db:data2";
    const a = await join(room);
    const b = await join(room, "u2");
    const forged = encoding.createEncoder();
    encoding.writeVarUint(forged, MESSAGE_ROOM_DATA);
    encoding.writeVarString(
      forged,
      JSON.stringify({ e: "x", s: 1, d: { kind: "delete", ids: ["all"] } }),
    );
    a.socket.send(encoding.toUint8Array(forged));
    await settle();
    expect(b.inbox.filter((m) => m.type === MESSAGE_ROOM_DATA)).toHaveLength(0);
    a.socket.close(1000, "bye");
    b.socket.close(1000, "bye");
  });

  it("relays awareness and events to the others, not back to the sender", async () => {
    const room = "db:relay1";
    const a = await join(room);
    const b = await join(room, "u2");
    const update = encoding.createEncoder();
    encoding.writeVarUint(update, 1);
    encoding.writeVarUint(update, 777);
    encoding.writeVarUint(update, 1);
    encoding.writeVarString(update, JSON.stringify({ user: { id: "u1" }, cursor: { x: 1 } }));
    const msg = encoding.createEncoder();
    encoding.writeVarUint(msg, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(msg, encoding.toUint8Array(update));
    a.socket.send(encoding.toUint8Array(msg));
    const ev = encoding.createEncoder();
    encoding.writeVarUint(ev, MESSAGE_CUSTOM);
    encoding.writeVarString(ev, "rows-changed");
    encoding.writeVarString(ev, JSON.stringify({ c: 777, p: null }));
    a.socket.send(encoding.toUint8Array(ev));
    await settle();
    expect(b.inbox.some((m) => m.type === MESSAGE_AWARENESS)).toBe(true);
    expect(b.inbox.find((m) => m.type === MESSAGE_CUSTOM)?.payload).toEqual([
      "rows-changed",
      JSON.stringify({ c: 777, p: null }),
    ]);
    expect(a.inbox.some((m) => m.type === MESSAGE_CUSTOM)).toBe(false);
    // Closing the sender announces its removal, even though awareness was in memory here.
    a.socket.close(1000, "bye");
    await settle();
    expect(b.inbox.filter((m) => m.type === MESSAGE_AWARENESS).length).toBeGreaterThanOrEqual(2);
    b.socket.close(1000, "bye");
  });
});
