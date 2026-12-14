import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const {
  accentGradient,
  clearAt,
  cleanText,
  isStatusEmoji,
  liveStatus,
  normaliseHex,
  readableOn,
  themeIdOf,
  untilLabel,
  contrast,
} = await import("@/lib/profile");
const { BACKGROUND_PRESETS, paintBackground, parseBackground } = await import(
  "@/lib/chat/background"
);

const statusRoute = await import("@app/api/me/status/route");
const profileRoute = await import("@app/api/me/profile/route");
const cardRoute = await import("@app/api/profiles/[userId]/route");
const mediaRoute = await import("@app/api/profile-media/[fileId]/route");
const roomsRoute = await import("@app/api/chat/rooms/route");
const prefsRoute = await import("@app/api/chat/rooms/[roomId]/prefs/route");
const membersRoute = await import("@app/api/chat/rooms/[roomId]/members/route");
const peopleRoute = await import("@app/api/chat/people/route");

const NOW = "2026-01-01T00:00:00.000Z";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "member");
  await seedUser(env, "bob", "member");
  await seedUser(env, "cat", "member", { workspaceId: null });
  signIn("ann");
});

const as = (user: string, workspace?: string) => {
  setRequestHeaders({
    "x-easel-test-user": user,
    ...(workspace ? { "x-easel-workspace": workspace } : {}),
  });
};

async function seedFile(
  id: string,
  options: {
    owner?: string;
    workspace?: string;
    mime?: string;
    size?: number;
    status?: string;
  } = {},
) {
  const workspace = options.workspace ?? DEFAULT_WORKSPACE;
  const key = `ws/${workspace}/uploads/${id}/pic.png`;
  env.objects.set(key, PNG);
  await env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, kind, created_at, updated_at) VALUES (?, ?, 'pic.png', ?, ?, ?, ?, ?, ?, 'upload', ?, ?)",
  )
    .bind(
      id,
      key,
      options.mime ?? "image/png",
      options.size ?? PNG.byteLength,
      `sha-${id}`,
      options.owner ?? "ann",
      options.status ?? "ready",
      workspace,
      NOW,
      NOW,
    )
    .run();
  return key;
}

const exists = async (id: string) =>
  (await rows(env, "SELECT 1 AS x FROM files WHERE id = ?", [id])).length > 0;

describe("profile helpers", () => {
  it("normalises colours and rejects junk", () => {
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("7c5cff")).toBe("#7c5cff");
    expect(normaliseHex("red")).toBeNull();
    expect(normaliseHex("#12345")).toBeNull();
    expect(normaliseHex(12)).toBeNull();
  });

  it("picks readable text and measures contrast", () => {
    expect(readableOn("#ffffff")).toBe("#16161a");
    expect(readableOn("#1e1b4b")).toBe("#ffffff");
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
  });

  it("accepts one emoji, including sequences and flags, and nothing else", () => {
    for (const e of ["😀", "🏳️‍🌈", "👍🏽", "🇬🇧", "1️⃣", "❤️"]) expect(isStatusEmoji(e)).toBe(true);
    for (const e of ["a", "😀😀", "", "<b>", "😀 ", "hi😀"]) expect(isStatusEmoji(e)).toBe(false);
  });

  it("cleans text: control characters out, blank runs squashed, length capped", () => {
    expect(cleanText("  hi\u0000 there  ", 80)).toBe("hi there");
    expect(cleanText("a\n\n\n\nb", 80)).toBe("a\n\nb");
    expect(cleanText("   ", 80)).toBeNull();
    expect([...cleanText("😀".repeat(100), 10)!]).toHaveLength(10);
  });

  it("lets a status run out", () => {
    const row = { emoji: "🎯", text: "Focusing", until: "2026-01-01T01:00:00.000Z", mode: "busy" };
    expect(liveStatus(row, Date.parse("2026-01-01T00:59:00Z"))?.mode).toBe("busy");
    expect(liveStatus(row, Date.parse("2026-01-01T01:00:00Z"))).toBeNull();
    expect(liveStatus({ emoji: null, text: null, until: null, mode: "auto" })).toBeNull();
    expect(liveStatus({ emoji: null, text: null, until: null, mode: "away" })?.mode).toBe("away");
    expect(liveStatus({ emoji: "🎯", text: null, until: null, mode: "nonsense" })?.mode).toBe(
      "auto",
    );
  });

  it("works out when a status clears", () => {
    const from = new Date("2026-01-07T10:30:00"); // a Wednesday, local time
    expect(clearAt("never", from)).toBeNull();
    expect(Date.parse(clearAt("30m", from)!) - from.getTime()).toBe(30 * 60_000);
    const today = new Date(clearAt("today", from)!);
    expect([today.getDate(), today.getHours(), today.getMinutes()]).toEqual([7, 23, 59]);
    const week = new Date(clearAt("week", from)!);
    expect(week.getDay()).toBe(0);
    expect(week.getDate()).toBe(11);
    expect(untilLabel("2026-01-01T02:00:00Z", Date.parse("2026-01-01T00:00:00Z"))).toBe(
      "Clears in 2 hours",
    );
    expect(untilLabel("2026-01-01T00:00:00Z", Date.parse("2026-01-02T00:00:00Z"))).toBeNull();
  });

  it("knows preset colour pairs", () => {
    expect(themeIdOf("#0ea5e9", "#14b8a6")).toBe("ocean");
    expect(themeIdOf("#0ea5e9", "#000000")).toBeNull();
    expect(accentGradient(null, null)).toBeNull();
    expect(accentGradient("#111111", "#222222")).toContain("#222222");
  });
});

describe("backgrounds", () => {
  it("keeps only valid backdrops", () => {
    expect(parseBackground({ kind: "preset", id: "aurora" })).toEqual({
      kind: "preset",
      id: "aurora",
    });
    expect(parseBackground({ kind: "preset", id: "nope" })).toBeNull();
    expect(parseBackground({ kind: "color", color: "#ABCDEF" })).toEqual({
      kind: "color",
      color: "#abcdef",
    });
    expect(parseBackground({ kind: "color", color: "red; background: url(x)" })).toBeNull();
    expect(parseBackground({ kind: "image", fileId: "a b" })).toBeNull();
    expect(parseBackground({ kind: "image", fileId: "f1", blur: 999, dim: 1 })).toEqual({
      kind: "image",
      fileId: "f1",
      blur: 20,
      dim: 25,
    });
    expect(parseBackground('{"kind":"preset","id":"dots"}')).toEqual({
      kind: "preset",
      id: "dots",
    });
    expect(parseBackground("not json")).toBeNull();
    expect(parseBackground(null)).toBeNull();
  });

  it("paints every preset", () => {
    for (const p of BACKGROUND_PRESETS) {
      const paint = paintBackground({ kind: "preset", id: p.id });
      expect(paint.style.backgroundImage).toBeTruthy();
    }
    const image = paintBackground({ kind: "image", fileId: "f", blur: 10, dim: 50 }, "/x.png");
    expect(image.dim).toBe(50);
    expect(image.style.filter).toBe("blur(10px)");
  });
});

describe("status API", () => {
  it("sets, shows and clears a status", async () => {
    const set = await call(statusRoute.PUT, {
      body: { emoji: "🎯", text: "  Focusing  ", mode: "busy" },
    });
    expect(set.status).toBe(200);
    expect(set.body.status).toMatchObject({ emoji: "🎯", text: "Focusing", mode: "busy" });

    as("bob");
    const card = await call(cardRoute.GET, { params: { userId: "ann" } });
    expect(card.body.profile.status).toMatchObject({ emoji: "🎯", text: "Focusing" });

    as("ann");
    expect((await call(statusRoute.DELETE)).body.status).toBeNull();
    as("bob");
    expect(
      (await call(cardRoute.GET, { params: { userId: "ann" } })).body.profile.status,
    ).toBeNull();
  });

  it("refuses what isn't an emoji, a past time, or an absurd future", async () => {
    expect((await call(statusRoute.PUT, { body: { emoji: "hello" } })).status).toBe(400);
    const past = new Date(Date.now() - 60_000).toISOString();
    expect((await call(statusRoute.PUT, { body: { text: "x", expiresAt: past } })).status).toBe(
      400,
    );
    expect((await call(statusRoute.PUT, { body: { text: "x", expiresAt: "soon" } })).status).toBe(
      400,
    );
    const far = new Date(Date.now() + 1000 * 86_400_000).toISOString();
    expect((await call(statusRoute.PUT, { body: { text: "x", expiresAt: far } })).status).toBe(400);
    expect((await call(statusRoute.PUT, { body: { mode: "invisible" } })).status).toBe(400);
  });

  it("treats an empty status as clearing it", async () => {
    await call(statusRoute.PUT, { body: { text: "hi" } });
    const res = await call(statusRoute.PUT, { body: { text: "   ", mode: "auto" } });
    expect(res.body.status).toBeNull();
    const [row] = await rows<{ status_text: string | null }>(
      env,
      "SELECT status_text FROM user_profiles WHERE user_id = 'ann' AND workspace_id = ''",
    );
    expect(row?.status_text).toBeNull();
  });

  it("hides a status once it has expired", async () => {
    await call(statusRoute.PUT, {
      body: { text: "brb", expiresAt: new Date(Date.now() + 60_000).toISOString() },
    });
    await env.DB.prepare(
      "UPDATE user_profiles SET status_expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = 'ann'",
    ).run();
    as("bob");
    expect(
      (await call(cardRoute.GET, { params: { userId: "ann" } })).body.profile.status,
    ).toBeNull();
  });
});

describe("profile API", () => {
  it("returns an empty profile for someone who never edited it", async () => {
    const res = await call(profileRoute.GET);
    expect(res.status).toBe(200);
    expect(res.body.card).toMatchObject({ id: "ann", bio: null, bannerUrl: null });
    expect(res.body.status).toBeNull();
  });

  it("merges the default profile with a workspace's, field by field", async () => {
    await call(profileRoute.PATCH, {
      body: {
        scope: "base",
        bio: "Hello everyone",
        pronouns: "she/her",
        accent: "#ff0000",
        accent2: "#0000ff",
      },
    });
    const merged = await call(profileRoute.PATCH, {
      body: { scope: "workspace", bio: "Only here" },
    });
    expect(merged.body.card).toMatchObject({
      bio: "Only here",
      pronouns: "she/her",
      accent: "#ff0000",
      accent2: "#0000ff",
    });
    expect(merged.body.base.bio).toBe("Hello everyone");
    expect(merged.body.workspace.pronouns).toBeNull();

    // A workspace colour replaces both of the default's, not just one.
    const recoloured = await call(profileRoute.PATCH, {
      body: { scope: "workspace", accent: "#00ff00" },
    });
    expect(recoloured.body.card).toMatchObject({ accent: "#00ff00", accent2: "#00ff00" });

    // Clearing the override puts the default back.
    const cleared = await call(profileRoute.PATCH, {
      body: { scope: "workspace", accent: null, bio: null },
    });
    expect(cleared.body.card).toMatchObject({
      bio: "Hello everyone",
      accent: "#ff0000",
      accent2: "#0000ff",
    });
  });

  it("validates colours, lengths and the second colour", async () => {
    expect(
      (await call(profileRoute.PATCH, { body: { scope: "base", accent: "blue" } })).status,
    ).toBe(400);
    expect(
      (await call(profileRoute.PATCH, { body: { scope: "base", accent2: "#123456" } })).status,
    ).toBe(400);
    expect(
      (await call(profileRoute.PATCH, { body: { scope: "base", bio: "x".repeat(2000) } })).status,
    ).toBe(400);
    const ok = await call(profileRoute.PATCH, { body: { scope: "base", bio: "é".repeat(190) } });
    expect(ok.status).toBe(200);
    const long = await call(profileRoute.PATCH, { body: { scope: "base", bio: "é".repeat(400) } });
    expect([...long.body.base.bio]).toHaveLength(190);
    expect(
      (await call(profileRoute.PATCH, { body: { scope: "base", pronouns: "they\n/ them " } })).body
        .base.pronouns,
    ).toBe("they / them");
  });

  it("keeps pictures and banners per workspace", async () => {
    await seedFile("f-avatar");
    const base = await call(profileRoute.PATCH, {
      body: { scope: "base", avatarFileId: "f-avatar" },
    });
    expect(base.status).toBe(403);
    const ok = await call(profileRoute.PATCH, {
      body: { scope: "workspace", avatarFileId: "f-avatar" },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.card.avatarUrl).toBe("/api/profile-media/f-avatar");
  });

  it("refuses files that aren't yours, aren't pictures, are too big, or are elsewhere", async () => {
    await seedFile("theirs", { owner: "bob" });
    await seedFile("doc", { mime: "application/pdf" });
    await seedFile("svg", { mime: "image/svg+xml" });
    await seedFile("huge", { size: 5 * 1024 * 1024 });
    await seedFile("pending", { status: "pending" });
    await seedWorkspace(env, "ws2");
    await seedMembership(env, "ws2", "ann");
    await seedFile("elsewhere", { workspace: "ws2" });
    const patch = (avatarFileId: string) =>
      call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId } });
    expect((await patch("theirs")).status).toBe(404);
    expect((await patch("nope")).status).toBe(404);
    expect((await patch("elsewhere")).status).toBe(404);
    expect((await patch("doc")).status).toBe(400);
    expect((await patch("svg")).status).toBe(400);
    expect((await patch("huge")).status).toBe(400);
    expect((await patch("pending")).status).toBe(400);
    // The same file is fine as a banner (8 MB) though not as a picture (4 MB).
    expect(
      (await call(profileRoute.PATCH, { body: { scope: "workspace", bannerFileId: "huge" } }))
        .status,
    ).toBe(200);
  });

  it("gives storage back when a picture is replaced or removed", async () => {
    await seedFile("old");
    await seedFile("new");
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: "old" } });
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: "new" } });
    expect(await exists("old")).toBe(false);
    expect(env.objects.has(`ws/${DEFAULT_WORKSPACE}/uploads/old/pic.png`)).toBe(false);
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: null } });
    expect(await exists("new")).toBe(false);
  });

  it("keeps a replaced file that something else still uses", async () => {
    await seedFile("shared");
    await seedFile("other");
    await env.DB.prepare(
      "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES ('shared', 'block', 'b1', NULL, ?)",
    )
      .bind(NOW)
      .run();
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: "shared" } });
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: "other" } });
    expect(await exists("shared")).toBe(true);
  });

  it("is per person and per workspace", async () => {
    await seedWorkspace(env, "ws2");
    await seedMembership(env, "ws2", "ann");
    await call(profileRoute.PATCH, { body: { scope: "workspace", bio: "default workspace" } });
    as("ann", "ws2");
    expect((await call(profileRoute.GET)).body.card.bio).toBeNull();
    await call(profileRoute.PATCH, { body: { scope: "workspace", bio: "second workspace" } });
    as("ann");
    expect((await call(profileRoute.GET)).body.card.bio).toBe("default workspace");
    as("bob");
    expect((await call(profileRoute.GET)).body.card.bio).toBeNull();
  });
});

describe("profile cards", () => {
  it("only shows people from the same workspace", async () => {
    as("ann");
    expect((await call(cardRoute.GET, { params: { userId: "bob" } })).status).toBe(200);
    expect((await call(cardRoute.GET, { params: { userId: "cat" } })).status).toBe(404);
    expect((await call(cardRoute.GET, { params: { userId: "ghost" } })).status).toBe(404);
  });

  it("shows a removed member as gone", async () => {
    await seedMembership(env, DEFAULT_WORKSPACE, "bob", "member", "removed");
    expect((await call(cardRoute.GET, { params: { userId: "bob" } })).status).toBe(404);
  });
});

describe("profile media", () => {
  it("is served to members of the workspace while it is on a profile, and nobody else", async () => {
    await seedFile("pic");
    await call(profileRoute.PATCH, { body: { scope: "workspace", avatarFileId: "pic" } });
    as("bob");
    const seen = await call(mediaRoute.GET, { params: { fileId: "pic" } });
    expect(seen.status).toBe(200);
    expect(seen.response.headers.get("content-type")).toBe("image/png");
    expect(seen.response.headers.get("cache-control")).toContain("immutable");
    expect(seen.response.headers.get("x-content-type-options")).toBe("nosniff");
    as("cat");
    expect((await call(mediaRoute.GET, { params: { fileId: "pic" } })).status).toBe(404);
    signIn(null);
    expect((await call(mediaRoute.GET, { params: { fileId: "pic" } })).status).toBe(401);
  });

  it("is not served for an upload that isn't on a profile, or with a bad id", async () => {
    await seedFile("plain");
    as("bob");
    expect((await call(mediaRoute.GET, { params: { fileId: "plain" } })).status).toBe(404);
    expect((await call(mediaRoute.GET, { params: { fileId: "../etc" } })).status).toBe(404);
  });

  it("stops being served after the picture is removed", async () => {
    await seedFile("pic2");
    await call(profileRoute.PATCH, { body: { scope: "workspace", bannerFileId: "pic2" } });
    await call(profileRoute.PATCH, { body: { scope: "workspace", bannerFileId: null } });
    as("bob");
    expect((await call(mediaRoute.GET, { params: { fileId: "pic2" } })).status).toBe(404);
  });
});

describe("chat people carry profiles", () => {
  it("lists people with their status, colours and workspace picture", async () => {
    await seedFile("face");
    await call(statusRoute.PUT, { body: { emoji: "🌴", text: "Away", mode: "away" } });
    await call(profileRoute.PATCH, {
      body: { scope: "workspace", avatarFileId: "face", accent: "#112233", accent2: "#445566" },
    });
    as("bob");
    const res = await call(peopleRoute.GET);
    const ann = res.body.people.find((p: any) => p.id === "ann");
    expect(ann).toMatchObject({
      avatarUrl: "/api/profile-media/face",
      accent: "#112233",
      accent2: "#445566",
      status: { emoji: "🌴", text: "Away", mode: "away" },
    });
    const bob = res.body.people.find((p: any) => p.id === "bob");
    expect(bob.status ?? null).toBeNull();
  });

  it("puts status in a conversation's member list", async () => {
    await call(statusRoute.PUT, { body: { text: "Heads down" } });
    as("bob");
    const dm = await call(roomsRoute.POST, { body: { kind: "dm", userId: "ann" } });
    expect(dm.status).toBe(200);
    expect(dm.body.room.members[0].status.text).toBe("Heads down");
    const members = await call(membersRoute.GET, { params: { roomId: dm.body.room.id } });
    expect(members.body.members.find((m: any) => m.id === "ann").status.text).toBe("Heads down");
  });
});

describe("conversation backgrounds", () => {
  const open = async () => {
    as("ann");
    const dm = await call(roomsRoute.POST, { body: { kind: "dm", userId: "bob" } });
    return dm.body.room.id as string;
  };
  const set = (roomId: string, background: unknown) =>
    call(prefsRoute.PATCH, { params: { roomId }, body: { background } });
  const mine = async (userId: string, roomId: string) => {
    as(userId);
    const res = await call(roomsRoute.GET);
    return res.body.rooms.find((r: any) => r.id === roomId)?.background ?? null;
  };

  it("keeps a backdrop per person", async () => {
    const roomId = await open();
    expect((await set(roomId, { kind: "preset", id: "aurora" })).status).toBe(200);
    expect(await mine("ann", roomId)).toEqual({ kind: "preset", id: "aurora" });
    expect(await mine("bob", roomId)).toBeNull();

    as("ann");
    expect((await set(roomId, { kind: "color", color: "#336699" })).status).toBe(200);
    expect(await mine("ann", roomId)).toEqual({ kind: "color", color: "#336699" });
    as("ann");
    expect((await set(roomId, null)).status).toBe(200);
    expect(await mine("ann", roomId)).toBeNull();
  });

  it("refuses backdrops it doesn't know", async () => {
    const roomId = await open();
    expect((await set(roomId, { kind: "preset", id: "gone" })).status).toBe(400);
    expect((await set(roomId, { kind: "color", color: "javascript:1" })).status).toBe(400);
    expect((await set(roomId, { kind: "url", url: "https://x" })).status).toBe(400);
  });

  it("takes only your own pictures from this workspace", async () => {
    const roomId = await open();
    await seedFile("mine", { owner: "ann" });
    await seedFile("his", { owner: "bob" });
    await seedFile("pdf", { mime: "application/pdf" });
    const image = (fileId: string) => ({ kind: "image", fileId, blur: 4, dim: 60 });
    expect((await set(roomId, image("his"))).status).toBe(404);
    expect((await set(roomId, image("pdf"))).status).toBe(400);
    expect((await set(roomId, image("nope"))).status).toBe(404);
    expect((await set(roomId, image("mine"))).status).toBe(200);
    expect(await mine("ann", roomId)).toEqual(image("mine"));
  });

  it("frees a picture when it is swapped out, but not one still in use elsewhere", async () => {
    const roomId = await open();
    await seedFile("p1");
    await seedFile("p2");
    const image = (fileId: string) => ({ kind: "image", fileId, blur: 0, dim: 50 });
    await set(roomId, image("p1"));
    await set(roomId, image("p2"));
    // The release runs after the response (waitUntil); give it a turn.
    await new Promise((r) => setTimeout(r, 20));
    expect(await exists("p1")).toBe(false);
    expect(await exists("p2")).toBe(true);
    await set(roomId, { kind: "preset", id: "dots" });
    await new Promise((r) => setTimeout(r, 20));
    expect(await exists("p2")).toBe(false);
  });
});
