import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(async () => {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS room_occupancy (room_id TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)",
  ).run();
});

const stub = (key: string) => env.MAIL_STREAM.get(env.MAIL_STREAM.idFromName(key));
const channel = (key: string) => `mail:${key}`;
const occupied = async (key: string) =>
  !!(await env.DB.prepare("SELECT 1 FROM room_occupancy WHERE room_id = ?")
    .bind(channel(key))
    .first());

const until = async (fn: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

async function open(key: string) {
  const res = await stub(key).fetch(
    `https://mail-stream/ws?channel=${encodeURIComponent(channel(key))}`,
    { headers: { upgrade: "websocket" } },
  );
  const socket = res.webSocket!;
  socket.accept();
  const inbox: string[] = [];
  socket.addEventListener("message", (e: MessageEvent) => inbox.push(e.data as string));
  return { res, socket, inbox };
}

const publish = (key: string, event: unknown) =>
  stub(key).fetch(`https://mail-stream/publish?channel=${encodeURIComponent(channel(key))}`, {
    method: "POST",
    body: JSON.stringify(event),
  });

describe("MailStream", () => {
  it("sends published events to every open tab of that member", async () => {
    const a = await open("w:u1");
    const b = await open("w:u1");
    expect(a.res.status).toBe(101);
    const res = await publish("w:u1", { kind: "new", threadId: "t1", subject: "Hi" });
    expect(await res.json()).toEqual({ delivered: 2 });
    await until(
      () => a.inbox.some((m) => m.includes('"t1"')) && b.inbox.some((m) => m.includes('"t1"')),
    );
    expect(JSON.parse(a.inbox[0]!)).toEqual({ kind: "new", threadId: "t1", subject: "Hi" });
    a.socket.close(1000);
    b.socket.close(1000);
  });

  it("does not leak events to another member", async () => {
    const mine = await open("w:u2");
    const theirs = await open("w:u3");
    await publish("w:u2", { kind: "changed" });
    await until(() => mine.inbox.some((m) => m.includes("changed")));
    expect(theirs.inbox).toEqual([]);
    mine.socket.close(1000);
    theirs.socket.close(1000);
  });

  it("answers pings without involving the object", async () => {
    const tab = await open("w:u4");
    tab.socket.send("ping");
    await until(() => tab.inbox.includes("pong"));
    tab.socket.close(1000);
  });

  it("records occupancy from the first tab until the last one leaves", async () => {
    const a = await open("w:u5");
    expect(await occupied("w:u5")).toBe(true);
    const b = await open("w:u5");
    a.socket.close(1000);
    // Give the close a moment to arrive: the row must survive while b is still here.
    await new Promise((r) => setTimeout(r, 100));
    expect(await occupied("w:u5")).toBe(true);
    b.socket.close(1000);
    await until(async () => !(await occupied("w:u5")));
  });

  it("clears a stale row when a publish finds nobody", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO room_occupancy VALUES (?, 'x')")
      .bind(channel("w:u6"))
      .run();
    const res = await publish("w:u6", { kind: "changed" });
    expect(await res.json()).toEqual({ delivered: 0 });
    expect(await occupied("w:u6")).toBe(false);
  });

  it("refuses an upgrade without a channel, and anything that isn't an upgrade", async () => {
    const noChannel = await stub("w:u7").fetch("https://mail-stream/ws", {
      headers: { upgrade: "websocket" },
    });
    expect(noChannel.status).toBe(400);
    const plain = await stub("w:u7").fetch("https://mail-stream/stream");
    expect(plain.status).toBe(426);
  });
});
