import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as awarenessProtocol from "y-protocols/awareness";

const { EaselProvider, reconnectDelay } = await import("@/editor/collab/provider");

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
  send(data: Uint8Array) {
    this.sent.push(data);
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
});
