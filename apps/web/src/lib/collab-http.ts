import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";

/**
 * Wire format of the HTTP fallback for page collaboration (`POST /collab/page/<pageId>`), used
 * when something between the browser and Cloudflare blocks WebSockets. One request carries
 * everything a socket would have sent since the last one, and its response everything the
 * socket would have received. See docs/architecture.md ("HTTP fallback").
 */

export const HTTP_SYNC_VERSION = 1;

/** First request of a session: answer with whatever the client lacks. */
export const REQ_INIT = 1;
/** The client is collaborating: route to the page's Durable Object. */
export const REQ_DO = 2;
/** Record that this client is here (written to D1 at most about once a minute). */
export const REQ_HEARTBEAT = 4;
/** The tab is going away. */
export const REQ_LEAVE = 8;

/** The client's update was dropped: it may not edit (the reason says why). */
export const RES_READONLY = 1;
/** Answered by the page's Durable Object rather than the Worker. */
export const RES_VIA_DO = 2;
/** The page is locked. */
export const RES_LOCKED = 4;

export type HttpSyncRequest = {
  flags: number;
  /** The client's awareness client id (its Y.Doc clientID). */
  clientId: number;
  /** Server revision the client last saw; "" when it has none. */
  rev: string;
  stateVector: Uint8Array;
  update: Uint8Array;
  awareness: Uint8Array;
  /** Custom events: the epoch and sequence number the client has seen. */
  eventEpoch: string;
  eventSeq: number;
};

export type HttpSyncEvent = { event: string; payload: unknown };

export type HttpSyncResponse = {
  flags: number;
  /** Other people (or tabs) on the page, websocket or HTTP. */
  peers: number;
  rev: string;
  reason: string;
  /** Everything the client lacks, relative to the state vector it sent. */
  diff: Uint8Array;
  /** The server's state vector after applying the client's update (empty if not loaded). */
  stateVector: Uint8Array;
  /** Every awareness state the server holds except the client's own (DO answers only). */
  awareness: Uint8Array;
  eventEpoch: string;
  eventSeq: number;
  events: HttpSyncEvent[];
};

const EMPTY = new Uint8Array(0);

export function encodeSyncRequest(req: HttpSyncRequest): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, HTTP_SYNC_VERSION);
  encoding.writeVarUint(e, req.flags);
  encoding.writeVarUint(e, req.clientId);
  encoding.writeVarString(e, req.rev);
  encoding.writeVarUint8Array(e, req.stateVector);
  encoding.writeVarUint8Array(e, req.update);
  encoding.writeVarUint8Array(e, req.awareness);
  encoding.writeVarString(e, req.eventEpoch);
  encoding.writeVarUint(e, req.eventSeq);
  return encoding.toUint8Array(e);
}

export function decodeSyncRequest(bytes: Uint8Array): HttpSyncRequest | null {
  try {
    const d = decoding.createDecoder(bytes);
    if (decoding.readVarUint(d) !== HTTP_SYNC_VERSION) return null;
    return {
      flags: decoding.readVarUint(d),
      clientId: decoding.readVarUint(d),
      rev: decoding.readVarString(d),
      stateVector: decoding.readVarUint8Array(d),
      update: decoding.readVarUint8Array(d),
      awareness: decoding.readVarUint8Array(d),
      eventEpoch: decoding.readVarString(d),
      eventSeq: decoding.readVarUint(d),
    };
  } catch {
    return null;
  }
}

export function encodeSyncResponse(res: Partial<HttpSyncResponse>): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, HTTP_SYNC_VERSION);
  encoding.writeVarUint(e, res.flags ?? 0);
  encoding.writeVarUint(e, res.peers ?? 0);
  encoding.writeVarString(e, res.rev ?? "");
  encoding.writeVarString(e, res.reason ?? "");
  encoding.writeVarUint8Array(e, res.diff ?? EMPTY);
  encoding.writeVarUint8Array(e, res.stateVector ?? EMPTY);
  encoding.writeVarUint8Array(e, res.awareness ?? EMPTY);
  encoding.writeVarString(e, res.eventEpoch ?? "");
  encoding.writeVarUint(e, res.eventSeq ?? 0);
  encoding.writeVarString(e, res.events?.length ? JSON.stringify(res.events) : "");
  return encoding.toUint8Array(e);
}

export function decodeSyncResponse(bytes: Uint8Array): HttpSyncResponse | null {
  try {
    const d = decoding.createDecoder(bytes);
    if (decoding.readVarUint(d) !== HTTP_SYNC_VERSION) return null;
    const res: HttpSyncResponse = {
      flags: decoding.readVarUint(d),
      peers: decoding.readVarUint(d),
      rev: decoding.readVarString(d),
      reason: decoding.readVarString(d),
      diff: decoding.readVarUint8Array(d),
      stateVector: decoding.readVarUint8Array(d),
      awareness: decoding.readVarUint8Array(d),
      eventEpoch: decoding.readVarString(d),
      eventSeq: decoding.readVarUint(d),
      events: [],
    };
    const events = decoding.readVarString(d);
    if (events) res.events = JSON.parse(events) as HttpSyncEvent[];
    return res;
  } catch {
    return null;
  }
}

/** Client ids named in an awareness update (to check a client only speaks for itself). */
export function awarenessClientIds(update: Uint8Array): number[] | null {
  try {
    const d = decoding.createDecoder(update);
    const ids: number[] = [];
    for (let i = decoding.readVarUint(d); i > 0; i--) {
      ids.push(decoding.readVarUint(d));
      decoding.readVarUint(d);
      decoding.readVarString(d);
    }
    return ids;
  } catch {
    return null;
  }
}
