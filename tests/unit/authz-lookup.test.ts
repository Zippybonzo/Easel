import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { GET: lookupPages } = await import("@app/api/pages/lookup/route");
const { GET: lookupFiles } = await import("@app/api/files/lookup/route");
const { fetchPages, fetchUsers } = await import("@/server/db/queries/lookup");
const { chunked } = await import("@/server/db/in-list");

let env: TestEnv;

async function seedFile(id: string, uploadedBy: string, name = `${id}.png`) {
  await env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at) VALUES (?, ?, ?, 'image/png', 10, ?, ?, 'ready', '2026-01-01', '2026-01-01')",
  )
    .bind(id, `uploads/${id}/${name}`, name, `sha-${id}`, uploadedBy)
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  await seedPage(env, "shared-page", { teamspaceId: "ts-open", title: "Roadmap" });
  await seedPage(env, "alice-private", { createdBy: "alice", title: "Alice diary" });
});

describe("page lookup", () => {
  it("never returns the title of a page the caller cannot view", async () => {
    signIn("bob");
    const { status, body } = await call(lookupPages, {
      path: "/api/pages/lookup?ids=shared-page,alice-private,missing",
    });
    expect(status).toBe(200);
    const byId = Object.fromEntries(body.pages.map((p: any) => [p.id, p]));
    expect(byId["shared-page"]).toMatchObject({ title: "Roadmap" });
    expect(byId["shared-page"].noAccess).toBeUndefined();
    expect(byId["alice-private"]).toEqual({
      id: "alice-private",
      title: "No access",
      icon: null,
      noAccess: true,
    });
    expect(byId.missing.noAccess).toBe(true);
  });

  it("returns the page to its owner", async () => {
    signIn("alice");
    const { body } = await call(lookupPages, { path: "/api/pages/lookup?ids=alice-private" });
    expect(body.pages).toEqual([{ id: "alice-private", title: "Alice diary", icon: null }]);
  });

  it("requires a signed-in caller", async () => {
    signIn(null);
    const { status } = await call(lookupPages, { path: "/api/pages/lookup?ids=shared-page" });
    expect(status).toBe(401);
  });

  it("handles more ids than D1 can bind in one statement", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 150; i++)
      ids.push(await seedPage(env, `bulk-${i}`, { teamspaceId: "ts-open" }));
    signIn("bob");
    const { status, body } = await call(lookupPages, {
      path: `/api/pages/lookup?ids=${ids.join(",")}`,
    });
    expect(status).toBe(200);
    expect(body.pages).toHaveLength(150);
    expect(body.pages.every((p: any) => !p.noAccess)).toBe(true);
    expect((await fetchPages(ids)).size).toBe(150);
    expect((await fetchUsers(Array.from({ length: 120 }, (_, i) => `u-${i}`))).size).toBe(0);
  });
});

describe("file lookup", () => {
  it("only names files the caller may read", async () => {
    await seedFile("01JAAAAAAAAAAAAAAAAAAAAAAA", "alice", "secret.pdf");
    await seedFile("01JBBBBBBBBBBBBBBBBBBBBBBB", "bob", "mine.pdf");
    signIn("bob");
    const { body } = await call(lookupFiles, {
      path: "/api/files/lookup?ids=01JAAAAAAAAAAAAAAAAAAAAAAA,01JBBBBBBBBBBBBBBBBBBBBBBB",
    });
    const byId = Object.fromEntries(body.files.map((f: any) => [f.id, f]));
    expect(byId["01JBBBBBBBBBBBBBBBBBBBBBBB"]).toEqual({
      id: "01JBBBBBBBBBBBBBBBBBBBBBBB",
      name: "mine.pdf",
      mime: "image/png",
    });
    expect(byId["01JAAAAAAAAAAAAAAAAAAAAAAA"]).toEqual({
      id: "01JAAAAAAAAAAAAAAAAAAAAAAA",
      name: "No access",
      mime: "",
      noAccess: true,
    });
  });
});

describe("chunked", () => {
  it("keeps every chunk within the bound-parameter budget", () => {
    const parts = chunked(Array.from({ length: 200 }, (_, i) => i));
    expect(parts.map((p) => p.length)).toEqual([90, 90, 20]);
    expect(parts.flat()).toHaveLength(200);
    expect(chunked([])).toEqual([]);
  });
});
