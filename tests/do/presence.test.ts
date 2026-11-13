import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const stub = (ws: string) => env.PRESENCE.get(env.PRESENCE.idFromName(`ws:${ws}`));

type Msg = { type: string; connId?: string; users?: { userId: string; pageId: string | null }[] };

async function join(ws: string, userId: string) {
  const res = await stub(ws).fetch("https://do/ws", {
    headers: { upgrade: "websocket", "x-easel-user": userId, "x-easel-name": userId },
  });
  const socket = res.webSocket!;
  socket.accept();
  const inbox: Msg[] = [];
  socket.addEventListener("message", (e) => inbox.push(JSON.parse(e.data as string)));
  await until(() => inbox.some((m) => m.type === "hello"));
  return { socket, inbox, connId: inbox.find((m) => m.type === "hello")!.connId! };
}

async function until(fn: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const navigate = (ws: string, connId: string, userId: string, pageId: string | null) =>
  stub(ws).fetch("https://do/navigate", {
    method: "POST",
    body: JSON.stringify({ connId, userId, pageId }),
  });

const last = (inbox: Msg[]) => [...inbox].reverse().find((m) => m.type === "presence")!;
const pageOf = (inbox: Msg[], userId: string) =>
  last(inbox).users!.find((u) => u.userId === userId)?.pageId ?? null;

describe("WorkspacePresence", () => {
  it("ignores a page id announced over the socket itself", async () => {
    const ws = "ws-ignore";
    const a = await join(ws, "a");
    const b = await join(ws, "b");
    a.socket.send(JSON.stringify({ type: "navigate", pageId: "PRIVATE" }));
    await new Promise((r) => setTimeout(r, 150));
    expect(pageOf(b.inbox, "a")).toBeNull();
    expect(JSON.stringify(b.inbox)).not.toContain("PRIVATE");
  });

  it("only tells a socket the page of people on its own verified page", async () => {
    const ws = "ws-scope";
    const a = await join(ws, "a");
    const b = await join(ws, "b");
    const c = await join(ws, "c");
    await navigate(ws, a.connId, "a", "SECRET");
    await navigate(ws, b.connId, "b", "SECRET");
    await navigate(ws, c.connId, "c", "OTHER");
    await until(() => pageOf(b.inbox, "a") === "SECRET");
    await new Promise((r) => setTimeout(r, 100));
    expect(pageOf(a.inbox, "b")).toBe("SECRET");
    expect(pageOf(c.inbox, "a")).toBeNull();
    expect(pageOf(c.inbox, "b")).toBeNull();
    expect(JSON.stringify(c.inbox.filter((m) => m.type === "presence").slice(-1))).not.toContain(
      "SECRET",
    );
    // Still online for everyone.
    expect(
      last(c.inbox)
        .users!.map((u) => u.userId)
        .sort(),
    ).toEqual(["a", "b", "c"]);
  });

  it("navigate only applies to the socket of the matching user", async () => {
    const ws = "ws-owner";
    const a = await join(ws, "a");
    const b = await join(ws, "b");
    await navigate(ws, a.connId, "b", "P");
    await new Promise((r) => setTimeout(r, 100));
    expect(pageOf(b.inbox, "a")).toBeNull();
    expect(pageOf(b.inbox, "b")).toBeNull();
  });
});
