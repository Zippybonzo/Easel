import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const roomsRoute = await import("@app/api/chat/rooms/route");
const roomRoute = await import("@app/api/chat/rooms/[roomId]/route");
const prefsRoute = await import("@app/api/chat/rooms/[roomId]/prefs/route");
const backgroundRoute = await import("@app/api/chat/rooms/[roomId]/background/route");

const NOW = "2026-01-01T00:00:00.000Z";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const AURORA = { kind: "preset", id: "aurora" };
const DOTS = { kind: "preset", id: "dots" };

let env: TestEnv;

const as = (user: string) => setRequestHeaders({ "x-easel-test-user": user });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "member");
  await seedUser(env, "bob", "member");
  await seedUser(env, "cy", "member");
  await seedUser(env, "ada", "admin");
  as("ann");
});

async function seedFile(id: string, owner = "ann") {
  const key = `ws/${DEFAULT_WORKSPACE}/uploads/${id}/pic.png`;
  env.objects.set(key, PNG);
  await env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, kind, created_at, updated_at) VALUES (?, ?, 'pic.png', 'image/png', ?, ?, ?, 'ready', ?, 'upload', ?, ?)",
  )
    .bind(id, key, PNG.byteLength, `sha-${id}`, owner, DEFAULT_WORKSPACE, NOW, NOW)
    .run();
}
const exists = async (id: string) =>
  (await rows(env, "SELECT 1 AS x FROM files WHERE id = ?", [id])).length > 0;

const shareBg = (user: string, roomId: string, background: unknown) => {
  as(user);
  return call(backgroundRoute.PUT, { params: { roomId }, body: { background } });
};
const prefs = (user: string, roomId: string, background: unknown) => {
  as(user);
  return call(prefsRoute.PATCH, { params: { roomId }, body: { background } });
};
const view = async (user: string, roomId: string) => {
  as(user);
  const res = await call(roomRoute.GET, { params: { roomId } });
  return res.body.room;
};
const listed = async (user: string, roomId: string) => {
  as(user);
  const res = await call(roomsRoute.GET);
  return res.body.rooms.find((r: any) => r.id === roomId);
};

const group = async () => {
  as("ann");
  const res = await call(roomsRoute.POST, { body: { kind: "group", members: ["bob", "cy"] } });
  return res.body.room.id as string;
};
const dm = async () => {
  as("ann");
  const res = await call(roomsRoute.POST, { body: { kind: "dm", userId: "bob" } });
  return res.body.room.id as string;
};
const channel = async () => {
  as("ann");
  const res = await call(roomsRoute.POST, {
    body: { kind: "channel", name: "plans", visibility: "public" },
  });
  return res.body.room.id as string;
};

describe("a background for the whole conversation", () => {
  it("shows to everyone, and each person can still pick their own", async () => {
    const id = await group();
    expect((await shareBg("ann", id, AURORA)).status).toBe(200);

    for (const user of ["ann", "bob", "cy"]) {
      const room = await view(user, id);
      expect(room.background).toEqual(AURORA);
      expect(room.backgroundSource).toBe("shared");
      expect(room.sharedBackground).toEqual(AURORA);
    }

    // Bob picks his own: it wins for him alone.
    expect((await prefs("bob", id, DOTS)).status).toBe(200);
    expect(await view("bob", id)).toMatchObject({ background: DOTS, backgroundSource: "own" });
    expect(await view("cy", id)).toMatchObject({ background: AURORA, backgroundSource: "shared" });

    // Cy turns it off for herself; the room keeps it for the others.
    expect((await prefs("cy", id, { kind: "none" })).status).toBe(200);
    expect(await view("cy", id)).toMatchObject({
      background: null,
      backgroundSource: "own",
      sharedBackground: AURORA,
    });
    expect(await view("ann", id)).toMatchObject({ background: AURORA });

    // Going back to the conversation's own: null follows it again.
    expect((await prefs("bob", id, null)).status).toBe(200);
    expect(await view("bob", id)).toMatchObject({ background: AURORA, backgroundSource: "shared" });
  });

  it("changes under everyone who hasn't chosen, and clears", async () => {
    const id = await group();
    await shareBg("ann", id, AURORA);
    await shareBg("ann", id, DOTS);
    expect(await view("bob", id)).toMatchObject({ background: DOTS });
    expect((await shareBg("ann", id, null)).status).toBe(200);
    expect(await view("bob", id)).toMatchObject({ background: null, backgroundSource: null });
  });

  it("only remembers 'none' when there is something to be rid of", async () => {
    const id = await dm();
    await prefs("ann", id, { kind: "none" });
    const own = await rows(
      env,
      "SELECT background_json FROM chat_members WHERE room_id = ? AND user_id = 'ann'",
      [id],
    );
    expect(own[0]?.background_json).toBeNull();
    // So a background set later still reaches her.
    await shareBg("bob", id, AURORA);
    expect(await view("ann", id)).toMatchObject({ background: AURORA });
  });

  it("is listed with the rooms, with whether you may set it", async () => {
    const id = await group();
    await shareBg("ann", id, AURORA);
    expect(await listed("bob", id)).toMatchObject({
      background: AURORA,
      backgroundSource: "shared",
      canShareBackground: false,
    });
    expect(await listed("ann", id)).toMatchObject({ canShareBackground: true });
  });

  it("says so in the conversation", async () => {
    const id = await group();
    await shareBg("ann", id, AURORA);
    await shareBg("ann", id, AURORA);
    await shareBg("ann", id, null);
    const lines = await rows(
      env,
      "SELECT body FROM chat_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq",
      [id],
    );
    expect(lines.map((l) => l.body).filter((b) => /background/.test(String(b)))).toEqual([
      "changed the chat background",
      "removed the chat background",
    ]);
  });

  it("refuses ones it doesn't know", async () => {
    const id = await group();
    expect((await shareBg("ann", id, { kind: "preset", id: "gone" })).status).toBe(400);
    expect((await shareBg("ann", id, { kind: "color", color: "red" })).status).toBe(400);
  });
});

describe("who may set it for everyone", () => {
  it("lets either person in a DM", async () => {
    const id = await dm();
    expect((await shareBg("bob", id, AURORA)).status).toBe(200);
    expect(await view("ann", id)).toMatchObject({ background: AURORA });
    expect((await shareBg("ann", id, DOTS)).status).toBe(200);
  });

  it("lets a group's owner and workspace admins, not other members", async () => {
    const id = await group();
    expect((await shareBg("bob", id, AURORA)).status).toBe(403);
    expect((await view("bob", id)).canShareBackground).toBe(false);
    expect((await shareBg("ann", id, AURORA)).status).toBe(200);

    // A workspace admin who is in the group may too.
    as("ann");
    await call((await import("@app/api/chat/rooms/[roomId]/members/route")).POST, {
      params: { roomId: id },
      body: { userIds: ["ada"] },
    });
    expect((await view("ada", id)).canShareBackground).toBe(true);
    expect((await shareBg("ada", id, DOTS)).status).toBe(200);
  });

  it("lets a channel's owner and workspace admins, not other members", async () => {
    const id = await channel();
    as("bob");
    await call((await import("@app/api/chat/rooms/[roomId]/join/route")).POST, {
      params: { roomId: id },
    });
    expect((await shareBg("bob", id, AURORA)).status).toBe(403);
    expect((await shareBg("ann", id, AURORA)).status).toBe(200);
    expect(await view("bob", id)).toMatchObject({ background: AURORA, canShareBackground: false });
    // A workspace admin who hasn't even joined may.
    expect((await view("ada", id)).canShareBackground).toBe(false);
    as("ada");
    await call((await import("@app/api/chat/rooms/[roomId]/join/route")).POST, {
      params: { roomId: id },
    });
    expect((await shareBg("ada", id, DOTS)).status).toBe(200);
  });

  it("hides a conversation from people who aren't in it", async () => {
    const id = await group();
    await seedUser(env, "dan", "member");
    expect((await shareBg("dan", id, AURORA)).status).toBe(404);
  });
});

describe("a picture for everyone", () => {
  const image = (fileId: string) => ({ kind: "image", fileId, blur: 3, dim: 60 });
  const fetchPicture = async (user: string, roomId: string, f: string) => {
    as(user);
    const res = await backgroundRoute.GET(
      new Request(`http://localhost/api/chat/rooms/${roomId}/background?f=${f}`),
      { params: Promise.resolve({ roomId }) },
    );
    return res.status;
  };

  it("must be the setter's own upload", async () => {
    const id = await group();
    await seedFile("his", "bob");
    expect((await shareBg("ann", id, image("his"))).status).toBe(404);
    await seedFile("mine", "ann");
    expect((await shareBg("ann", id, image("mine"))).status).toBe(200);
  });

  it("is served to the conversation, only while it is the picture in use", async () => {
    const id = await group();
    await seedFile("pic", "ann");
    await seedFile("other", "ann");
    await shareBg("ann", id, image("pic"));
    expect(await fetchPicture("bob", id, "pic")).toBe(200);
    expect(await fetchPicture("bob", id, "other")).toBe(404);
    expect(await fetchPicture("bob", id, "")).toBe(404);
    await seedUser(env, "dan", "member");
    expect(await fetchPicture("dan", id, "pic")).toBe(404);
  });

  it("is let go when replaced, but not while someone's own choice still uses it", async () => {
    const id = await group();
    await seedFile("p1", "ann");
    await seedFile("p2", "ann");
    await shareBg("ann", id, image("p1"));
    await shareBg("ann", id, image("p2"));
    await new Promise((r) => setTimeout(r, 20));
    expect(await exists("p1")).toBe(false);
    expect(await exists("p2")).toBe(true);

    // Someone's personal choice naming a file keeps it alive when the room lets go.
    await env.DB.prepare(
      "UPDATE chat_members SET background_json = ? WHERE room_id = ? AND user_id = 'bob'",
    )
      .bind(JSON.stringify(image("p2")), id)
      .run();
    await shareBg("ann", id, null);
    await new Promise((r) => setTimeout(r, 20));
    expect(await exists("p2")).toBe(true);
  });
});
