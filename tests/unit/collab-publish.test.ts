import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { publishRoomDelta, writerClientId } = await import("@/server/collab/publish");

let env: TestEnv;
let calls: { url: string; body: any }[];
const delta = { actor: null, scope: "db1", kind: "upsert" as const, records: [{ id: "r" }] };
const ROOM = "db:01ARZ3NDEKTSV4RRFFQ69G5FAV";

beforeEach(() => {
  env = installTestEnv();
  calls = [];
  (env as any).PAGE_DOC = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return Response.json({ ok: true, delivered: 1 });
      },
    }),
  };
});

describe("publishRoomDelta", () => {
  it("makes no Durable Object call for an empty room", async () => {
    await publishRoomDelta(ROOM, delta);
    expect(calls).toHaveLength(0);
  });

  it("calls the room once, with every delta of a batch, when it is occupied", async () => {
    await env.DB.prepare("INSERT INTO room_occupancy (room_id, since) VALUES (?, ?)")
      .bind(ROOM, new Date().toISOString())
      .run();
    // The "empty" answer from the previous check is cached for a few seconds; a new room id
    // avoids depending on that timing.
    const other = "db:01ARZ3NDEKTSV4RRFFQ69G5FAW";
    await env.DB.prepare("INSERT INTO room_occupancy (room_id, since) VALUES (?, ?)")
      .bind(other, new Date().toISOString())
      .run();
    await publishRoomDelta(other, [delta, { ...delta, kind: "delete", ids: ["x"] }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.deltas).toHaveLength(2);
    expect(calls[0]!.url).toContain("room-publish");
  });

  it("reads occupancy once, then from the isolate cache", async () => {
    const room = "db:01ARZ3NDEKTSV4RRFFQ69G5FAX";
    const spy = vi.spyOn(env.DB, "prepare");
    await publishRoomDelta(room, delta);
    await publishRoomDelta(room, delta);
    await publishRoomDelta(room, delta);
    expect(spy.mock.calls.filter(([sql]) => String(sql).includes("room_occupancy"))).toHaveLength(
      1,
    );
    expect(calls).toHaveLength(0);
  });

  it("never throws", async () => {
    (env as any).PAGE_DOC = {
      idFromName: () => "x",
      get: () => ({
        fetch: async () => {
          throw new Error("boom");
        },
      }),
    };
    const room = "db:01ARZ3NDEKTSV4RRFFQ69G5FAY";
    await env.DB.prepare("INSERT INTO room_occupancy (room_id, since) VALUES (?, ?)")
      .bind(room, "now")
      .run();
    await expect(publishRoomDelta(room, delta)).resolves.toBeUndefined();
  });
});

describe("writerClientId", () => {
  it("finds the client id for one room in the header", () => {
    const h = new Headers({ "x-easel-room": "db:AAA:11,db:BBB:22" });
    expect(writerClientId(h, "db:BBB")).toBe(22);
    expect(writerClientId(h, "db:CCC")).toBeUndefined();
    expect(writerClientId(null, "db:AAA")).toBeUndefined();
  });
});
