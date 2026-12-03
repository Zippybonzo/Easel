import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => import("./support/next-headers"));
vi.mock("@/server/chat/directory", () => ({
  activeWorkspaceMembers: async (_ws: string, ids: string[]) => new Set(ids),
  agentsById: async () => ({}),
  peopleById: async () => ({}),
}));
vi.mock("@/server/chat/realtime", () => ({
  later: () => {},
  liveMembers: async () => new Set<string>(),
  publishToRoom: async () => {},
  publishUnread: async () => {},
}));

const { _test } = await import("@/server/chat/messages");

const ME = "01M7GTD51PJ8XPDYZNZ0DW5KHD";
const ADA = "01M7GTD51R7T4965PY4VBMAFPG";
const room = { id: "r", workspace_id: "w" } as Parameters<typeof _test.pingsFor>[0];
const none = { users: [], agents: [], rooms: [], pages: [], broadcast: null };
const reply = (over: Record<string, unknown> = {}) =>
  ({ author_id: ADA, agent_id: null, kind: "text", ...over }) as Parameters<
    typeof _test.pingsFor
  >[2];

describe("reply pings", () => {
  it("tell the person answered by default", async () => {
    expect(await _test.pingsFor(room, none, reply(), ME)).toEqual([ADA]);
  });

  it("stay quiet when the replier turns the ping off", async () => {
    expect(await _test.pingsFor(room, none, reply(), ME, undefined, false)).toEqual([]);
  });

  it("still reach someone the reply @-mentions, ping or not", async () => {
    const mentions = { ...none, users: [ADA] };
    expect(await _test.pingsFor(room, mentions, reply(), ME, undefined, false)).toEqual([ADA]);
  });

  it("never ping an agent's author, or yourself", async () => {
    expect(await _test.pingsFor(room, none, reply({ agent_id: "easel" }), ME)).toEqual([]);
    expect(await _test.pingsFor(room, none, reply({ author_id: ME }), ME)).toEqual([]);
  });
});
