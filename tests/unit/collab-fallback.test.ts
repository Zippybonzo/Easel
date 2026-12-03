import { decodeSyncRequest, encodeSyncResponse } from "@/lib/collab-http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

const { EaselProvider } = await import("@/editor/collab/provider");
const { RoomClient, HTTP_ROOM_POLL_MS } = await import("@/collab/room-client");
const { clearWsBlocked, markWsBlocked, wsBlocked } = await import("@/lib/ws-health");

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send() {}
  close(code = 1006, reason = "") {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

const pageSockets = () => FakeSocket.all.filter((s) => s.url.includes("/ws/"));
const probes = () => FakeSocket.all.filter((s) => s.url.endsWith("/collab/probe"));
const user = { id: "u1", name: "U", color: "#123456", avatarUrl: null };

describe("collaboration without WebSockets", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const serverDoc = new Y.Doc();
  let roomRev = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    roomRev = 0;
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/collab/page/")) {
        const req = decodeSyncRequest(init!.body as Uint8Array)!;
        return new Response(
          encodeSyncResponse({
            rev: "r",
            diff: Y.encodeStateAsUpdate(serverDoc, req.stateVector),
            stateVector: Y.encodeStateVector(serverDoc),
          }) as Uint8Array<ArrayBuffer>,
        );
      }
      if (url.startsWith("/collab/room/")) return Response.json({ peers: 1, rev: roomRev });
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", { protocol: "https:", host: "easel.test" });
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Math, "random").mockReturnValue(1);
  });

  afterEach(() => {
    clearWsBlocked();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("switches a page to HTTP when sockets never open and the probe fails too", async () => {
    const provider = new EaselProvider("page");
    pageSockets()[0]!.close();
    await vi.advanceTimersByTimeAsync(1000);
    pageSockets()[1]!.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(probes()).toHaveLength(1);
    probes()[0]!.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(wsBlocked()).toBe(true);
    expect(provider.transport).toBe("http");
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/collab/page/page")).toBe(true);
    expect(provider.status).toBe("connected");
    expect(provider.synced).toBe(true);
    // No more sockets are tried.
    const count = pageSockets().length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(pageSockets()).toHaveLength(count);
    provider.destroy();
  });

  it("keeps using sockets when the probe gets through (the trouble is elsewhere)", async () => {
    const provider = new EaselProvider("page");
    pageSockets()[0]!.close();
    await vi.advanceTimersByTimeAsync(1000);
    pageSockets()[1]!.close();
    await vi.advanceTimersByTimeAsync(0);
    probes()[0]!.onmessage?.({ data: "ok" });
    await vi.advanceTimersByTimeAsync(0);
    expect(wsBlocked()).toBe(false);
    expect(provider.transport).toBe("ws");
    provider.destroy();
  });

  it("goes straight to HTTP when this browser already knows sockets are blocked", async () => {
    markWsBlocked();
    const provider = new EaselProvider("page");
    await vi.advanceTimersByTimeAsync(0);
    expect(pageSockets()).toHaveLength(0);
    expect(provider.transport).toBe("http");
    provider.destroy();
  });

  it("goes back to sockets once another tab finds they work again", async () => {
    markWsBlocked();
    const provider = new EaselProvider("page");
    await vi.advanceTimersByTimeAsync(0);
    clearWsBlocked();
    expect(provider.transport).toBe("ws");
    expect(pageSockets()).toHaveLength(1);
    provider.destroy();
  });

  it("polls a room's revision instead of opening its socket, and refetches when it moves", async () => {
    markWsBlocked();
    const room = new RoomClient("db:X", user);
    const resyncs: string[] = [];
    room.onData((delta) => resyncs.push(delta.kind));
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all.filter((s) => s.url.includes("/ws/room/"))).toHaveLength(0);
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/collab/room/")),
    ).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(HTTP_ROOM_POLL_MS);
    expect(resyncs).toHaveLength(0);
    roomRev = 1;
    await vi.advanceTimersByTimeAsync(HTTP_ROOM_POLL_MS);
    expect(resyncs).toEqual(["resync"]);
    room.destroy();
  });
});
