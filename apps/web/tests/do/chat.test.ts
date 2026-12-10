import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS room_occupancy (room_id TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS chat_live (workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (workspace_id, user_id))",
];

beforeAll(async () => {
  for (const sql of SCHEMA) await env.DB.prepare(sql).run();
});

const until = async (fn: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

const room = (id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(`chat:${id}`));
const occupied = async (id: string) =>
  !!(await env.DB.prepare("SELECT 1 FROM room_occupancy WHERE room_id = ?")
    .bind(`chat:${id}`)
    .first());

async function join(roomId: string, userId: string) {
  const res = await room(roomId).fetch(`https://chat-room/ws?room=${roomId}`, {
    headers: { upgrade: "websocket", "x-easel-user": userId },
  });
  const socket = res.webSocket!;
  socket.accept();
  const inbox: Record<string, unknown>[] = [];
  let closed: number | null = null;
  socket.addEventListener("message", (e: MessageEvent) => inbox.push(JSON.parse(e.data as string)));
  socket.addEventListener("close", (e: CloseEvent) => {
    closed = e.code;
  });
  return { socket, inbox, closed: () => closed };
}

describe("ChatRoom", () => {
  it("records occupancy while anyone is connected and tells everyone who is here", async () => {
    const a = await join("r1", "u1");
    expect(await occupied("r1")).toBe(true);
    const b = await join("r1", "u2");
    await until(() => a.inbox.some((m) => m.t === "peers" && (m.users as string[]).length === 2));
    b.socket.close(1000);
    await until(() =>
      a.inbox.some((m) => m.t === "peers" && JSON.stringify(m.users) === JSON.stringify(["u1"])),
    );
    a.socket.close(1000);
    await until(async () => !(await occupied("r1")));
  });

  it("publishes to every socket and clears a stale row when nobody is there", async () => {
    const a = await join("r2", "u1");
    const b = await join("r2", "u2");
    const res = await room("r2").fetch("https://chat-room/publish?room=r2", {
      method: "POST",
      body: JSON.stringify({ t: "message", id: "m1" }),
    });
    expect(await res.json()).toEqual({ delivered: 2 });
    await until(() => [a, b].every((s) => s.inbox.some((m) => m.id === "m1")));
    a.socket.close(1000);
    b.socket.close(1000);

    await env.DB.prepare("INSERT OR REPLACE INTO room_occupancy VALUES ('chat:r3', 'x')").run();
    const empty = await room("r3").fetch("https://chat-room/publish?room=r3", {
      method: "POST",
      body: "{}",
    });
    expect(await empty.json()).toEqual({ delivered: 0 });
    expect(await occupied("r3")).toBe(false);
  });

  it("relays typing to the others only, and takes who from the socket", async () => {
    const a = await join("r4", "u1");
    const b = await join("r4", "u2");
    a.socket.send(JSON.stringify({ t: "typing", userId: "someone-else" }));
    await until(() => b.inbox.some((m) => m.t === "typing"));
    expect(b.inbox.find((m) => m.t === "typing")).toEqual({ t: "typing", userId: "u1" });
    expect(a.inbox.some((m) => m.t === "typing")).toBe(false);
    a.socket.close(1000);
    b.socket.close(1000);
  });

  it("closes a removed member's sockets, and everyone's when the gates change", async () => {
    const a = await join("r5", "u1");
    const b = await join("r5", "u2");
    await room("r5").fetch("https://chat-room/kick", {
      method: "POST",
      body: JSON.stringify({ userId: "u2" }),
    });
    await until(() => b.closed() === 4003);
    expect(a.closed()).toBeNull();
    await room("r5").fetch("https://chat-room/kick", {
      method: "POST",
      body: JSON.stringify({ userId: "*" }),
    });
    await until(() => a.closed() === 4000);
  });

  it("refuses an upgrade without a person or a room", async () => {
    const res = await room("r6").fetch("https://chat-room/ws", {
      headers: { upgrade: "websocket" },
    });
    expect(res.status).toBe(400);
  });
});

const hub = (ws: string) => env.CHAT_HUB.get(env.CHAT_HUB.idFromName(`ws:${ws}`));

async function stream(ws: string, userId: string) {
  const res = await hub(ws).fetch(`https://chat-hub/ws?ws=${ws}`, {
    headers: { upgrade: "websocket", "x-easel-user": userId },
  });
  const socket = res.webSocket!;
  socket.accept();
  const inbox: Record<string, unknown>[] = [];
  socket.addEventListener("message", (e: MessageEvent) => inbox.push(JSON.parse(e.data as string)));
  return { res, inbox, close: () => socket.close(1000) };
}

const live = async (ws: string) =>
  (
    await env.DB.prepare("SELECT user_id FROM chat_live WHERE workspace_id = ? ORDER BY user_id")
      .bind(ws)
      .all<{ user_id: string }>()
  ).results.map((r) => r.user_id);

describe("ChatHub", () => {
  it("sends each person only their own unread news, and lists who is live", async () => {
    const mine = await stream("w1", "u1");
    const theirs = await stream("w1", "u2");
    expect(mine.res.status).toBe(101);
    await until(async () => (await live("w1")).length === 2);
    const res = await hub("w1").fetch("https://chat-hub/publish?ws=w1", {
      method: "POST",
      body: JSON.stringify({ deliveries: [{ users: ["u1"], event: { roomId: "r", seq: 3 } }] }),
    });
    expect(await res.json()).toEqual({ delivered: 1 });
    await until(() => mine.inbox.some((m) => m.seq === 3));
    expect(theirs.inbox).toEqual([]);
    mine.close();
    await until(async () => (await live("w1")).join() === "u2");
    theirs.close();
    await until(async () => (await live("w1")).length === 0);
  });

  it("keeps a member live until their last socket closes", async () => {
    const one = await stream("w3", "u1");
    const two = await stream("w3", "u1");
    await until(async () => (await live("w3")).length === 1);
    one.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(await live("w3")).toEqual(["u1"]);
    two.close();
    await until(async () => (await live("w3")).length === 0);
  });

  it("refuses a plain request and an upgrade without a person", async () => {
    expect((await hub("w4").fetch("https://chat-hub/ws?ws=w4")).status).toBe(426);
    const res = await hub("w4").fetch("https://chat-hub/ws?ws=w4", {
      headers: { upgrade: "websocket" },
    });
    expect(res.status).toBe(400);
  });

  it("clears live rows for people it no longer holds a stream for", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO chat_live VALUES ('w2', 'ghost', 'x')").run();
    const res = await hub("w2").fetch("https://chat-hub/publish?ws=w2", {
      method: "POST",
      body: JSON.stringify({ deliveries: [{ users: ["ghost"], event: {} }] }),
    });
    expect(await res.json()).toEqual({ delivered: 0 });
    expect(await live("w2")).toEqual([]);
  });
});
