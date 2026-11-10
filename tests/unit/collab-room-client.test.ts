import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as awarenessProtocol from "y-protocols/awareness";
import * as Y from "yjs";

const { RoomClient } = await import("@/collab/room-client");
const { patchCursor } = await import("@/collab/cursor");

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = "";
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: Uint8Array | string) {
    if (typeof data !== "string") this.sent.push(data);
  }
  close(code = 1005) {
    this.readyState = 3;
    this.onclose?.({ code, reason: "" });
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
}

const me = { id: "u1", name: "Me", color: "#111111", avatarUrl: null };
const peer = { id: "u2", name: "Ann", color: "#22aa22", avatarUrl: null };
const kind = (m: Uint8Array) => m[0];
const awarenessCount = (s: FakeSocket) => s.sent.filter((m) => kind(m) === 1).length;
const latest = () => FakeSocket.all[FakeSocket.all.length - 1]!;

function peerAwareness(state: unknown, clientId = 4242, clock = 1) {
  const doc = new Y.Doc();
  (doc as { clientID: number }).clientID = clientId;
  const aw = new awarenessProtocol.Awareness(doc);
  clearInterval(aw._checkInterval);
  aw.meta.set(clientId, { clock: clock - 1, lastUpdated: 0 });
  aw.setLocalState(state as Record<string, unknown>);
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 1);
  encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(aw, [clientId]));
  return encoding.toUint8Array(e).buffer;
}

function dataMessage(epoch: string, seq: number, delta: Record<string, unknown>) {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 6);
  encoding.writeVarString(e, JSON.stringify({ e: epoch, s: seq, d: delta }));
  return encoding.toUint8Array(e).buffer;
}

function customMessage(event: string, c: number, p: unknown) {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 5);
  encoding.writeVarString(e, event);
  encoding.writeVarString(e, JSON.stringify({ c, p }));
  return encoding.toUint8Array(e).buffer;
}

const make = () =>
  new RoomClient("db:01ARZ3NDEKTSV4RRFFQ69G5FAV", me, {
    createSocket: (url) => new FakeSocket(url) as unknown as WebSocket,
    url: "ws://x/ws/room/db",
  });

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

describe("RoomClient", () => {
  it("announces itself once on connect, then sends nothing while alone", () => {
    const room = make();
    const socket = latest();
    socket.open();
    expect(awarenessCount(socket)).toBe(1);
    room.setCursor({ x: 1, y: 1 });
    room.setCursor({ x: 2, y: 2 });
    room.broadcast("rows-changed", { n: 1 });
    vi.advanceTimersByTime(1000);
    expect(awarenessCount(socket)).toBe(1);
    expect(socket.sent.filter((m) => kind(m) === 5)).toHaveLength(0);
    room.destroy();
  });

  it("shows peers in stable order and re-announces when one arrives", () => {
    const room = make();
    const socket = latest();
    socket.open();
    socket.onmessage?.({ data: peerAwareness({ user: peer, cursor: null, lastActive: 1 }, 9000) });
    socket.onmessage?.({
      data: peerAwareness({ user: { ...peer, id: "u3" }, cursor: { x: 1 }, lastActive: 2 }, 5000),
    });
    expect(room.getSnapshot().peers.map((p) => p.clientId)).toEqual([5000, 9000]);
    vi.advanceTimersByTime(150);
    expect(awarenessCount(socket)).toBe(2);
    room.destroy();
  });

  it("coalesces cursor changes to one message per 100ms once a peer is present", () => {
    const room = make();
    const socket = latest();
    socket.open();
    socket.onmessage?.({ data: peerAwareness({ user: peer, cursor: null, lastActive: 1 }) });
    vi.advanceTimersByTime(150);
    const before = awarenessCount(socket);
    for (let i = 0; i < 20; i++) room.setCursor({ x: i, y: 0 });
    expect(awarenessCount(socket)).toBe(before);
    vi.advanceTimersByTime(100);
    expect(awarenessCount(socket)).toBe(before + 1);
    room.destroy();
  });

  it("merges pointer and selection with the cursor writer", () => {
    const room = make();
    const socket = latest();
    socket.open();
    socket.onmessage?.({ data: peerAwareness({ user: peer, cursor: null, lastActive: 1 }) });
    vi.advanceTimersByTime(150);
    const api = {
      peers: [],
      connected: true,
      setCursor: room.setCursor,
      broadcast: room.broadcast,
      on: room.on,
      onData: room.onData,
    };
    patchCursor(api as never, { x: 5, y: 6 });
    patchCursor(api as never, { cell: { rowId: "r", fieldId: "f" } });
    patchCursor(api as never, { x: undefined, y: undefined });
    const state = room.awareness.getLocalState() as { cursor: unknown };
    expect(state.cursor).toEqual({ cell: { rowId: "r", fieldId: "f" } });
    room.destroy();
  });

  it("delivers events from peers with the sender, and sends its own only when not alone", () => {
    const room = make();
    const socket = latest();
    socket.open();
    const seen: unknown[] = [];
    room.on("ping", (payload, from) => seen.push([payload, from?.user.name]));
    socket.onmessage?.({ data: peerAwareness({ user: peer, cursor: null, lastActive: 1 }, 4242) });
    socket.onmessage?.({ data: customMessage("ping", 4242, { a: 1 }) });
    expect(seen).toEqual([[{ a: 1 }, "Ann"]]);
    room.broadcast("ping", { b: 2 });
    const sent = socket.sent.filter((m) => kind(m) === 5);
    expect(sent).toHaveLength(1);
    const d = decoding.createDecoder(sent[0]!);
    decoding.readVarUint(d);
    expect(decoding.readVarString(d)).toBe("ping");
    room.destroy();
  });
});

describe("RoomClient data deltas", () => {
  const base = { actor: null, scope: "db1", kind: "upsert" as const };

  it("delivers in order and never refetches on its own", () => {
    const room = make();
    latest().open();
    const got: unknown[] = [];
    room.onData((d) => got.push([d.seq, d.kind]));
    room.receiveData("e1", 1, { ...base, seq: 0 });
    room.receiveData("e1", 2, { ...base, seq: 0 });
    expect(got).toEqual([
      [1, "upsert"],
      [2, "upsert"],
    ]);
    room.destroy();
  });

  it("treats a jump inside one epoch as a gap and asks for one resync", () => {
    const room = make();
    latest().open();
    const got: string[] = [];
    room.onData((d) => got.push(`${d.seq}:${d.kind}`));
    room.receiveData("e1", 1, { ...base, seq: 0 });
    room.receiveData("e1", 4, { ...base, seq: 0 });
    expect(got).toEqual(["1:upsert", "-1:resync"]);
    room.destroy();
  });

  it("accepts a new epoch (object woke from hibernation) without a resync", () => {
    const room = make();
    latest().open();
    const got: string[] = [];
    room.onData((d) => got.push(`${d.seq}:${d.kind}`));
    room.receiveData("e1", 7, { ...base, seq: 0 });
    room.receiveData("e2", 1, { ...base, seq: 0 });
    expect(got).toEqual(["7:upsert", "1:upsert"]);
    room.destroy();
  });

  it("drops the echo of its own write and resyncs after a reconnect", () => {
    const room = make();
    const socket = latest();
    socket.open();
    const got: string[] = [];
    room.onData((d) => got.push(`${d.seq}:${d.kind}`));
    room.receiveData("e1", 1, {
      ...base,
      seq: 0,
      actor: { userId: "u1", clientId: room.clientId },
    });
    expect(got).toEqual([]);
    socket.close(1006);
    vi.advanceTimersByTime(40_000);
    latest().open();
    expect(got).toEqual(["-1:resync"]);
    room.destroy();
  });

  it("gives up on a room that never opened, and on a final close", () => {
    const room = make();
    for (let i = 0; i < 12; i++) {
      latest().close(1006);
      vi.advanceTimersByTime(40_000);
    }
    expect(FakeSocket.all.length).toBeLessThanOrEqual(7);
    room.destroy();
    FakeSocket.all = [];
    const second = make();
    latest().open();
    latest().close(4403);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    second.destroy();
  });
});
