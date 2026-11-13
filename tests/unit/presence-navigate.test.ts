import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const navigations: { connId: string; userId: string; pageId: string | null }[] = [];
vi.mock("@/server/durable-objects/client", async (original) => ({
  ...(await original<typeof import("@/server/durable-objects/client")>()),
  presenceStub: () => ({
    fetch: async (_url: string, init: RequestInit) => {
      navigations.push(JSON.parse(init.body as string));
      return Response.json({ ok: true });
    },
  }),
}));

const route = await import("@app/api/presence/navigate/route");

let env: TestEnv;
const ULID = (s: string) => s.padEnd(26, "0");

const navigate = (pageId: string | null) =>
  call(route.POST, { body: { ws: "ws-default", connId: "c1", pageId } });

beforeEach(async () => {
  env = installTestEnv();
  navigations.length = 0;
  await seedUser(env, "alice");
  await seedUser(env, "kit");
  await seedUser(env, "gus", "guest");
  await seedPage(env, ULID("SECRET"), { createdBy: "alice" });
  await seedPage(env, ULID("SHARED"), { createdBy: "alice" });
  await seedShare(env, ULID("SHARED"), "user", "kit", "view");
});

describe("POST /api/presence/navigate", () => {
  it("records a page the caller can open", async () => {
    signIn("alice");
    const res = await navigate(ULID("SECRET"));
    expect(res.body.pageId).toBe(ULID("SECRET"));
    expect(navigations).toEqual([{ connId: "c1", userId: "alice", pageId: ULID("SECRET") }]);
  });

  it("records nothing for a page the caller cannot open, or one that does not exist", async () => {
    signIn("kit");
    expect((await navigate(ULID("SECRET"))).body.pageId).toBeNull();
    expect((await navigate(ULID("ZZZZ"))).body.pageId).toBeNull();
    expect(navigations.every((n) => n.pageId === null)).toBe(true);
    expect((await navigate(ULID("SHARED"))).body.pageId).toBe(ULID("SHARED"));
  });

  it("never records for a guest, and always names the caller, not the body", async () => {
    signIn("gus");
    expect((await navigate(ULID("SHARED"))).body).toEqual({ ok: false });
    expect(navigations).toEqual([]);
  });
});
