import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";

const {
  AWARENESS_PEER_TIMEOUT_MS,
  AWARENESS_RENEW_MS,
  EaselProvider,
  HIDDEN_PARK_MS,
  IDLE_PARK_MS,
  reconnectDelay,
} = await import("@/editor/collab/provider");

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  binaryType = "";
  sent: Uint8Array[] = [];
  closedWith: number | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  pings = 0;
  send(data: Uint8Array | string) {
    if (data === "ping") this.pings++;
    else this.sent.push(data as Uint8Array);
  }
  close(code = 1005, reason = "") {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.closedWith = code;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1]!;
const awarenessMessages = (socket: FakeSocket) => socket.sent.filter((m) => m[0] === 1).length;

function sync(socket: FakeSocket) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeSyncStep2(encoder, new Y.Doc());
  socket.onmessage?.({ data: encoding.toUint8Array(encoder).buffer });
}

function peerJoins(
  socket: FakeSocket,
  peer = new awarenessProtocol.Awareness(new Y.Doc()),
): awarenessProtocol.Awareness {
  clearInterval(peer._checkInterval);
  peer.setLocalStateField("user", { name: "Peer" });
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(peer, [peer.clientID]),
  );
  socket.onmessage?.({ data: encoding.toUint8Array(encoder).buffer });
  return peer;
}

/** The local client's state in the last awareness message the socket sent. */
function lastSentState(socket: FakeSocket, clientId: number): unknown {
  const message = socket.sent.filter((m) => m[0] === 1).at(-1)!;
  const receiver = new awarenessProtocol.Awareness(new Y.Doc());
  clearInterval(receiver._checkInterval);
  receiver.setLocalState(null);
  const decoder = decoding.createDecoder(message);
  decoding.readVarUint(decoder);
  const update = decoding.readVarUint8Array(decoder);
  const length = decoding.readVarUint(decoding.createDecoder(update));
  expect(length).toBeGreaterThan(0);
  awarenessProtocol.applyAwarenessUpdate(receiver, update, "test");
  return receiver.getStates().get(clientId) ?? null;
}

describe("collab provider", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", { protocol: "https:", host: "easel.test" });
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Math, "random").mockReturnValue(1);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("backs off with jitter up to thirty seconds", () => {
    expect(reconnectDelay(1, () => 0)).toBe(500);
    expect(reconnectDelay(1, () => 1)).toBe(1000);
    expect(reconnectDelay(3, () => 1)).toBe(4000);
    expect(reconnectDelay(20, () => 0)).toBe(15_000);
    expect(reconnectDelay(20, () => 1)).toBe(30_000);
  });

  it("coalesces cursor updates but sends removals at once", () => {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    peerJoins(socket);
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    provider.awareness.setLocalStateField("cursor", 1);
    provider.awareness.setLocalStateField("cursor", 2);
    provider.awareness.setLocalStateField("cursor", 3);
    expect(awarenessMessages(socket)).toBe(before);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    awarenessProtocol.removeAwarenessStates(provider.awareness, [provider.doc.clientID], "unload");
    expect(awarenessMessages(socket)).toBe(before + 2);
    provider.destroy();
  });

  it("keeps backing off across connections that open and drop", () => {
    const provider = new EaselProvider("page");
    latest().open();
    latest().close(1006);
    vi.advanceTimersByTime(999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    latest().open();
    latest().close(1006);
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    provider.destroy();
  });

  it("reconnects as soon as the browser comes back online", () => {
    const provider = new EaselProvider("page");
    latest().open();
    latest().close(1006);
    expect(provider.status).toBe("disconnected");
    window.dispatchEvent(new Event("online"));
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(2);
    provider.destroy();
  });

  it("reconnects when a socket opens but never syncs", () => {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    vi.advanceTimersByTime(15_000);
    expect(socket.closedWith).toBe(4000);
    expect(provider.status).toBe("disconnected");
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    provider.destroy();
  });

  it("stops for good when the workspace is unavailable", () => {
    const provider = new EaselProvider("page");
    const statuses: [string, string | undefined][] = [];
    provider.onStatus((status, reason) => statuses.push([status, reason]));
    latest().open();
    latest().close(1008, "This workspace is unavailable");
    expect(statuses.at(-1)).toEqual(["readonly", "This workspace is unavailable"]);
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    provider.destroy();
  });

  it("stops and says so when the session has expired", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const provider = new EaselProvider("page");
    latest().close(1006);
    await vi.waitFor(() => expect(provider.status).toBe("readonly"));
    expect(provider.reason).toMatch(/session has expired/);
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    provider.destroy();
  });

  // What y-protocols' 15s check interval does to keep a state from timing out.
  const renew = (awareness: awarenessProtocol.Awareness) =>
    awareness.setLocalState(awareness.getLocalState());

  it("sends no awareness at all while nobody else is on the page", () => {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    sync(socket);
    provider.setUser({ id: "u1", name: "Me", color: "#000" });
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    for (let i = 0; i < 4; i++) {
      renew(provider.awareness);
      vi.advanceTimersByTime(30_000);
    }
    expect(awarenessMessages(socket)).toBe(before);
    expect(socket.pings).toBe(4);
    // Cursor moves have nobody to reach either; whoever joins gets the current state.
    provider.awareness.setLocalStateField("cursor", 1);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before);
    peerJoins(socket);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    provider.destroy();
  });

  it("re-announces itself when someone joins and renews while they stay", () => {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    sync(socket);
    provider.setUser({ id: "u1", name: "Me", color: "#000" });
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    const peer = peerJoins(socket);
    expect(provider.awareness.getStates().has(peer.clientID)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    renew(provider.awareness);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 2);
    provider.destroy();
  });

  it("stops pinging once the socket closes", () => {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    sync(socket);
    vi.advanceTimersByTime(30_000);
    expect(socket.pings).toBe(1);
    socket.close(1006);
    vi.advanceTimersByTime(90_000);
    expect(socket.pings).toBe(1);
    provider.destroy();
  });
  function connected() {
    const provider = new EaselProvider("page");
    const socket = latest();
    socket.open();
    sync(socket);
    provider.setUser({ id: "u1", name: "Me", color: "#000" });
    return { provider, socket };
  }

  it("renews an unchanged state once a minute while a peer is present", () => {
    const { provider, socket } = connected();
    const peer = peerJoins(socket);
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    vi.advanceTimersByTime(AWARENESS_RENEW_MS - 1000);
    expect(awarenessMessages(socket)).toBe(before);
    // Keep the peer alive the way it would renew itself.
    peerJoins(socket, peer);
    vi.advanceTimersByTime(10_000);
    expect(awarenessMessages(socket)).toBe(before + 1);
    provider.destroy();
  });

  it("drops a silent peer locally without telling the Durable Object", () => {
    const { provider, socket } = connected();
    const peer = peerJoins(socket);
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    vi.advanceTimersByTime(AWARENESS_PEER_TIMEOUT_MS - 10_000);
    expect(provider.awareness.getStates().has(peer.clientID)).toBe(true);
    vi.advanceTimersByTime(15_000);
    expect(provider.awareness.getStates().has(peer.clientID)).toBe(false);
    // Two renewals went out while the peer was there; nothing for the timeout itself.
    expect(awarenessMessages(socket)).toBe(before + 2);
    vi.advanceTimersByTime(AWARENESS_RENEW_MS * 3);
    expect(awarenessMessages(socket)).toBe(before + 2);
    provider.destroy();
  });

  it("withdraws its cursor while hidden and restores it when shown", () => {
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", page);
    const { provider, socket } = connected();
    const peer = peerJoins(socket);
    vi.advanceTimersByTime(100);
    const before = awarenessMessages(socket);
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(HIDDEN_PARK_MS - 5000);
    expect(provider.awareness.getLocalState()).not.toBeNull();
    // The check runs every 5s, so parking lands within one tick of the threshold.
    vi.advanceTimersByTime(10_000);
    expect(provider.awareness.getLocalState()).toBeNull();
    expect(awarenessMessages(socket)).toBe(before + 1);
    expect(lastSentState(socket, provider.doc.clientID)).toBeNull();
    // Hidden for a long time: the peer keeps renewing, we send nothing more.
    for (let i = 0; i < 10; i++) {
      peerJoins(socket, peer);
      vi.advanceTimersByTime(AWARENESS_RENEW_MS);
    }
    expect(awarenessMessages(socket)).toBe(before + 1);
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 2);
    expect(lastSentState(socket, provider.doc.clientID)).toMatchObject({ user: { name: "Me" } });
    provider.destroy();
  });

  it("withdraws its cursor after five idle minutes and restores it on input", () => {
    const { provider, socket } = connected();
    const peer = peerJoins(socket);
    vi.advanceTimersByTime(100);
    for (let elapsed = 0; elapsed < IDLE_PARK_MS; elapsed += AWARENESS_RENEW_MS) {
      peerJoins(socket, peer);
      vi.advanceTimersByTime(AWARENESS_RENEW_MS);
    }
    expect(provider.awareness.getLocalState()).toBeNull();
    const before = awarenessMessages(socket);
    window.dispatchEvent(new Event("pointermove"));
    expect(provider.awareness.getLocalState()).toMatchObject({ user: { name: "Me" } });
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    provider.destroy();
  });

  it("answers a peer that comes back after withdrawing", () => {
    const { provider, socket } = connected();
    const peer = peerJoins(socket);
    vi.advanceTimersByTime(100);
    const remove = (state: Record<string, unknown> | null) => {
      peer.setLocalState(state);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(peer, [peer.clientID]),
      );
      socket.onmessage?.({ data: encoding.toUint8Array(encoder).buffer });
    };
    remove(null);
    expect(provider.awareness.getStates().has(peer.clientID)).toBe(false);
    const before = awarenessMessages(socket);
    remove({ user: { name: "Peer" } });
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    provider.destroy();
  });

  it("tells a newcomer it has no cursor when it parked while alone", () => {
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", page);
    const { provider, socket } = connected();
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(HIDDEN_PARK_MS + 5000);
    const before = awarenessMessages(socket);
    expect(provider.awareness.getLocalState()).toBeNull();
    peerJoins(socket);
    vi.advanceTimersByTime(100);
    expect(awarenessMessages(socket)).toBe(before + 1);
    expect(lastSentState(socket, provider.doc.clientID)).toBeNull();
    provider.destroy();
  });
});
