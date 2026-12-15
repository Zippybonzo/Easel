import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, objectAges, rows, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { handleJob } = await import("@/server/queue/handlers");

let env: TestEnv;
const WS = "ws-gc";

async function file(id: string, options: { updatedAt?: string; status?: string } = {}) {
  const key = `ws/${WS}/uploads/${id}/f.png`;
  await env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, kind, created_at, updated_at) VALUES (?, ?, 'f.png', 'image/png', 3, ?, 'u', ?, ?, 'upload', '2020-01-01', ?)",
  )
    .bind(id, key, `sha-${id}`, options.status ?? "ready", WS, options.updatedAt ?? "2020-01-01")
    .run();
  env.objects.set(key, new Uint8Array([1]));
  return key;
}

beforeEach(() => {
  env = installTestEnv();
});

describe("orphan clean-up", () => {
  it("deletes ready files nothing uses, and keeps used ones", async () => {
    const orphan = await file("orphan");
    const used = await file("used");
    const fresh = await file("fresh", { updatedAt: new Date().toISOString() });
    const sticker = await file("sticker");
    await env.DB.prepare(
      "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES ('used', 'block', 'p:b', 'p', '2026')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO workspace_stickers (id, workspace_id, name, file_id, created_by, created_at) VALUES ('s1', ?, 'hi', 'sticker', 'u', '2026')",
    )
      .bind(WS)
      .run();
    await handleJob({ type: "gc_files" });
    expect(env.objects.has(orphan)).toBe(false);
    expect(await rows(env, "SELECT id FROM files WHERE id = 'orphan'")).toEqual([]);
    expect(env.objects.has(used)).toBe(true);
    expect(env.objects.has(fresh)).toBe(true);
    expect(env.objects.has(sticker)).toBe(true);
  });

  it("deletes R2 objects with no row, but not recent ones, rows' own keys or variants of live files", async () => {
    const live = await file("live");
    await env.DB.prepare(
      "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES ('live', 'block', 'p:b', 'p', '2026')",
    ).run();
    env.objects.set(`ws/${WS}/variants/live.thumb.webp`, new Uint8Array([2]));
    env.objects.set(`ws/${WS}/variants/gone.thumb.webp`, new Uint8Array([2]));
    env.objects.set(`ws/${WS}/uploads/stray/f.png`, new Uint8Array([3]));
    env.objects.set(`ws/${WS}/uploads/new/f.png`, new Uint8Array([3]));
    objectAges.set(`ws/${WS}/uploads/new/f.png`, new Date());
    await handleJob({ type: "gc_r2", prefix: "ws/" });
    expect(env.objects.has(live)).toBe(true);
    expect(env.objects.has(`ws/${WS}/variants/live.thumb.webp`)).toBe(true);
    expect(env.objects.has(`ws/${WS}/variants/gone.thumb.webp`)).toBe(false);
    expect(env.objects.has(`ws/${WS}/uploads/stray/f.png`)).toBe(false);
    expect(env.objects.has(`ws/${WS}/uploads/new/f.png`)).toBe(true);
  });

  it("deletes avatars that are no longer a user's picture", async () => {
    await seedUser(env, "av-user");
    await env.DB.prepare(
      "UPDATE users SET avatar_url = '/api/avatars/av-user/aaaaaaaaaaaaaaaa' WHERE id = 'av-user'",
    ).run();
    env.objects.set("avatars/av-user/aaaaaaaaaaaaaaaa", new Uint8Array([1]));
    env.objects.set("avatars/av-user/bbbbbbbbbbbbbbbb", new Uint8Array([1]));
    env.objects.set("avatars/nobody/cccccccccccccccc", new Uint8Array([1]));
    await handleJob({ type: "gc_r2", prefix: "avatars/" });
    expect(env.objects.has("avatars/av-user/aaaaaaaaaaaaaaaa")).toBe(true);
    expect(env.objects.has("avatars/av-user/bbbbbbbbbbbbbbbb")).toBe(false);
    expect(env.objects.has("avatars/nobody/cccccccccccccccc")).toBe(false);
  });
});
