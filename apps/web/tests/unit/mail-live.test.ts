import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  seedMembership,
  seedUser,
  seedWorkspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { MAIL_HIDDEN_LINGER_MS, mailChannel, mailReconnectDelay, mailSocketAwake } = await import(
  "@/lib/mail/live"
);
const { deliverMail } = await import("@/server/mail/stream");
const { handleWebSocket } = await import("@/server/ws");
const { setEnvOverride } = await import("@/server/cf");

describe("live mail scheduling", () => {
  it("backs off reconnects exponentially from one second, capped at thirty", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(mailReconnectDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
    expect(mailReconnectDelay(-3)).toBe(1_000);
  });

  it("holds a socket while visible and for a while after being hidden, then lets it go", () => {
    const now = 1_000_000;
    expect(mailSocketAwake({ visible: true, hiddenSince: null, now })).toBe(true);
    expect(mailSocketAwake({ visible: true, hiddenSince: now - 10 * 60_000, now })).toBe(true);
    expect(mailSocketAwake({ visible: false, hiddenSince: now - 1_000, now })).toBe(true);
    expect(
      mailSocketAwake({ visible: false, hiddenSince: now - MAIL_HIDDEN_LINGER_MS + 1, now }),
    ).toBe(true);
    expect(mailSocketAwake({ visible: false, hiddenSince: now - MAIL_HIDDEN_LINGER_MS, now })).toBe(
      false,
    );
  });

  it("names the occupancy row per member and home workspace", () => {
    expect(mailChannel("ws1", "u1")).toBe("mail:ws1:u1");
  });
});

let env: TestEnv;
let calls: { name: string; url: string; body?: unknown }[];
let delivered: number;

const occupy = (channel: string) =>
  env.DB.prepare("INSERT INTO room_occupancy (room_id, since) VALUES (?, ?)")
    .bind(channel, new Date().toISOString())
    .run();

beforeEach(() => {
  env = installTestEnv();
  calls = [];
  delivered = 1;
  (env as any).MAIL_STREAM = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async (url: string, init?: RequestInit) => {
        calls.push({ name, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.includes("/publish")) return Response.json({ delivered });
        return new Response(null, { status: 200 });
      },
    }),
  };
});

describe("deliverMail", () => {
  it("never wakes the object when no tab of that member is connected", async () => {
    await deliverMail("w1", "u1", { kind: "changed" });
    expect(calls).toEqual([]);
  });

  it("publishes once to the member's object while a tab is connected", async () => {
    await occupy(mailChannel("w1", "u2"));
    await deliverMail("w1", "u2", { kind: "changed", threadId: "t1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe("w1:u2");
    expect(calls[0]!.url).toContain(`channel=${encodeURIComponent("mail:w1:u2")}`);
    expect(calls[0]!.body).toEqual({ kind: "changed", threadId: "t1" });
  });

  it("stops calling for a while once the object says nobody is there", async () => {
    await occupy(mailChannel("w1", "u3"));
    delivered = 0;
    await deliverMail("w1", "u3", { kind: "changed" });
    await deliverMail("w1", "u3", { kind: "changed" });
    expect(calls).toHaveLength(1);
  });

  it("reads occupancy once, then from the isolate cache", async () => {
    const spy = vi.spyOn(env.DB, "prepare");
    await deliverMail("w1", "u4", { kind: "changed" });
    await deliverMail("w1", "u4", { kind: "changed" });
    expect(spy.mock.calls.filter(([sql]) => String(sql).includes("room_occupancy"))).toHaveLength(
      1,
    );
  });

  it("never throws", async () => {
    await occupy(mailChannel("w1", "u5"));
    (env as any).MAIL_STREAM = {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async () => {
          throw new Error("boom");
        },
      }),
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deliverMail("w1", "u5", { kind: "changed" })).resolves.toBeUndefined();
    quiet.mockRestore();
  });
});

describe("/ws/mail", () => {
  const B = "ws-b";
  const open = async (userId: string | null, workspaceId: string) => {
    const response = await handleWebSocket(
      new Request(`http://localhost/ws/mail?ws=${workspaceId}`, {
        headers: { upgrade: "websocket", ...(userId ? { "x-easel-test-user": userId } : {}) },
      }),
      env,
    );
    setEnvOverride(env);
    return response;
  };
  const homeIn = (userId: string, workspaceId: string) =>
    env.DB.prepare(
      "INSERT INTO mail_users (user_id, workspace_id, created_at, updated_at) VALUES (?, ?, 'x', 'x')",
    )
      .bind(userId, workspaceId)
      .run();

  it("connects a member to their own mail object, keyed by their mail's home", async () => {
    await seedWorkspace(env, B);
    await seedUser(env, "abe");
    await seedMembership(env, B, "abe");
    await homeIn("abe", B);
    expect((await open("abe", DEFAULT_WORKSPACE)).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe(`${B}:abe`);
    expect(calls[0]!.url).toContain(`channel=${encodeURIComponent(`mail:${B}:abe`)}`);
  });

  it("refuses visitors, non-members, guests and people without Mail", async () => {
    await seedWorkspace(env, B);
    await seedUser(env, "abe");
    await seedUser(env, "gus", "guest");
    await seedUser(env, "nel");
    await homeIn("abe", DEFAULT_WORKSPACE);
    await homeIn("gus", DEFAULT_WORKSPACE);
    expect((await open(null, DEFAULT_WORKSPACE)).status).toBe(401);
    expect((await open("abe", B)).status).toBe(404);
    expect((await open("gus", DEFAULT_WORKSPACE)).status).toBe(404);
    expect((await open("nel", DEFAULT_WORKSPACE)).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
