import {
  type HttpSyncRequest,
  REQ_DO,
  REQ_INIT,
  REQ_LEAVE,
  RES_VIA_DO,
  decodeSyncRequest,
  encodeSyncResponse,
} from "@/lib/collab-http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as awarenessProtocol from "y-protocols/awareness";
import * as Y from "yjs";

const { COLLAB_REFRESH_MS, HttpSync, SOLO_POLL_MS, SOLO_SAVE_DEBOUNCE_MS, SOLO_SAVE_MAX_WAIT_MS } =
  await import("@/editor/collab/http-sync");

/** A stand-in for the Worker and the page's object: one document, a scripted head count. */
class FakeServer {
  doc = new Y.Doc();
  peers = 0;
  peerStates = new awarenessProtocol.Awareness(new Y.Doc());
  requests: HttpSyncRequest[] = [];
  fail = false;
  constructor() {
    clearInterval(this.peerStates._checkInterval);
    this.peerStates.setLocalState(null);
  }
  fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (this.fail) throw new TypeError("network down");
    const req = decodeSyncRequest(init.body as Uint8Array)!;
    this.requests.push(req);
    if (req.update.byteLength > 2) Y.applyUpdate(this.doc, req.update);
    const viaDo = (req.flags & REQ_DO) !== 0;
    const ids = [...this.peerStates.getStates().keys()];
    return new Response(
      encodeSyncResponse({
        flags: viaDo ? RES_VIA_DO : 0,
        peers: this.peers,
        rev: `rev-${Y.encodeStateVector(this.doc).join(".")}`,
        diff: Y.encodeStateAsUpdate(this.doc, req.stateVector),
        stateVector: Y.encodeStateVector(this.doc),
        awareness:
          viaDo && ids.length
            ? awarenessProtocol.encodeAwarenessUpdate(this.peerStates, ids)
            : new Uint8Array(0),
      }) as Uint8Array<ArrayBuffer>,
    );
  });
  get doRequests() {
    return this.requests.filter((r) => r.flags & REQ_DO).length;
  }
}

function setup(state: { hidden?: boolean; idle?: boolean } = {}) {
  const server = new FakeServer();
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  clearInterval(awareness._checkInterval);
  awareness.setLocalStateField("user", { name: "Me" });
  const origin = {};
  const events = { synced: 0, connected: 0, disconnected: 0, readOnly: [] as string[] };
  const sync = new HttpSync(
    {
      doc,
      awareness,
      origin,
      isHidden: () => !!state.hidden,
      isIdle: () => !!state.idle,
      onSynced: () => events.synced++,
      onConnected: () => events.connected++,
      onDisconnected: () => events.disconnected++,
      onReadOnly: (reason) => events.readOnly.push(reason),
      onRevoked: () => {},
      onHalt: () => {},
      onCustom: () => {},
    },
    "PAGE",
    { fetch: server.fetch as unknown as typeof fetch, url: "/collab/page/PAGE" },
  );
  const type = (text: string) => doc.getText("t").insert(doc.getText("t").length, text);
  return { server, doc, awareness, sync, events, type, state };
}

describe("HTTP collaboration transport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(1);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("syncs once on start, then only polls the Worker every 30s while alone", async () => {
    const { server, events } = setup();
    server.doc.getText("t").insert(0, "from the server");
    await vi.advanceTimersByTimeAsync(0);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]!.flags & REQ_INIT).toBeTruthy();
    expect(events.synced).toBe(1);
    // Straight after, one push of anything the server lacks (edits stored offline, say).
    await vi.advanceTimersByTimeAsync(10);
    expect(server.requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(SOLO_POLL_MS - 20);
    expect(server.requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(20);
    expect(server.requests).toHaveLength(3);
    expect(server.doRequests).toBe(0);
  });

  it("saves a solo edit a few seconds after typing stops, never through the object", async () => {
    const { server, type } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    const before = server.requests.length;
    type("a");
    await vi.advanceTimersByTimeAsync(1000);
    type("b");
    await vi.advanceTimersByTimeAsync(SOLO_SAVE_DEBOUNCE_MS - 1);
    expect(server.requests).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.requests).toHaveLength(before + 1);
    expect(server.doc.getText("t").toString()).toBe("ab");
    expect(server.doRequests).toBe(0);
  });

  it("saves at least every 20s while typing never pauses", async () => {
    const { server, type } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    const before = server.requests.length;
    for (let t = 0; t < SOLO_SAVE_MAX_WAIT_MS; t += 1000) {
      type("x");
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(server.requests.length - before).toBe(1);
    expect(server.doc.getText("t").length).toBeGreaterThanOrEqual(19);
  });

  it("asks for nothing while hidden, but hands over unsaved edits at once", async () => {
    const { server, type, sync, state } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    type("unsaved");
    state.hidden = true;
    sync.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.doc.getText("t").toString()).toBe("unsaved");
    const count = server.requests.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(server.requests).toHaveLength(count);
    state.hidden = false;
    sync.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.requests).toHaveLength(count + 1);
  });

  it("goes through the object once someone else is here, and backs off as things go quiet", async () => {
    const { server, type, sync } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    server.peers = 1;
    await vi.advanceTimersByTimeAsync(SOLO_POLL_MS);
    expect(sync.mode).toBe("collab");
    // A full exchange with the object straight away.
    await vi.advanceTimersByTimeAsync(0);
    expect(server.doRequests).toBeGreaterThanOrEqual(1);

    const before = server.requests.length;
    type("live");
    await vi.advanceTimersByTimeAsync(800);
    expect(server.requests.length).toBe(before + 1);
    expect(server.requests.at(-1)!.flags & REQ_DO).toBeTruthy();

    // Quiet for a long while: mostly Worker-only checks, an object sync about once a minute.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const quietStart = server.requests.length;
    const doStart = server.doRequests;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const quietRequests = server.requests.length - quietStart;
    const quietDo = server.doRequests - doStart;
    expect(quietDo).toBeLessThanOrEqual(Math.ceil((10 * 60_000) / COLLAB_REFRESH_MS) + 1);
    expect(quietRequests).toBeLessThanOrEqual(31);
  });

  it("stops polling the object once idle", async () => {
    const { server, state } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    server.peers = 1;
    await vi.advanceTimersByTimeAsync(SOLO_POLL_MS);
    state.idle = true;
    await vi.advanceTimersByTimeAsync(5_000);
    const doStart = server.doRequests;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(server.doRequests - doStart).toBe(0);
  });

  it("goes back to solo when everyone else has left, and forgets their cursors", async () => {
    const { server, sync, awareness } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    server.peers = 1;
    const peer = new awarenessProtocol.Awareness(new Y.Doc());
    clearInterval(peer._checkInterval);
    peer.setLocalStateField("user", { name: "Peer" });
    awarenessProtocol.applyAwarenessUpdate(
      server.peerStates,
      awarenessProtocol.encodeAwarenessUpdate(peer, [peer.clientID]),
      null,
    );
    await vi.advanceTimersByTimeAsync(SOLO_POLL_MS + 100);
    expect(awareness.getStates().has(peer.clientID)).toBe(true);

    server.peers = 0;
    awarenessProtocol.removeAwarenessStates(server.peerStates, [peer.clientID], null);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sync.mode).toBe("solo");
    expect(awareness.getStates().has(peer.clientID)).toBe(false);
  });

  it("keeps edits made while the network is down and sends them when it is back", async () => {
    const { server, type, events } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    server.fail = true;
    type("offline edit");
    await vi.advanceTimersByTimeAsync(SOLO_SAVE_DEBOUNCE_MS);
    expect(events.disconnected).toBe(1);
    server.fail = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.doc.getText("t").toString()).toBe("offline edit");
    expect(events.connected).toBeGreaterThanOrEqual(2);
  });

  it("says goodbye with what is unsaved when torn down", async () => {
    const { server, type, sync } = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    type("last words");
    sync.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const last = server.requests.at(-1)!;
    expect(last.flags & REQ_LEAVE).toBeTruthy();
    expect(server.doc.getText("t").toString()).toBe("last words");
  });
});
