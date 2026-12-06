import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  seedMembership,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/ui/app/public-document", () => ({ PublicDocument: () => null }));
vi.mock("@/ui/page-icon", () => ({ PageIcon: () => null }));

(globalThis as { React?: unknown }).React = React;

const { localClear } = await import("@/server/cache/local");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createView } = await import("@/server/db/queries/views");
const { submitForm, updateForm, resolvePublicForm } = await import("@/server/db/queries/forms");
const { publishPage } = await import("@/server/db/queries/shares");
const { default: PublishedPage, generateMetadata } = await import(
  "@app/(public)/p/[ws]/[slug]/page"
);
const { default: LegacyPage } = await import("@app/(public)/p/[ws]/page");
const { default: PublicFormPage, generateMetadata: formMetadata } = await import(
  "@app/(public)/f/[token]/page"
);
const { GET: responsesRoute } = await import("@app/api/forms/[viewId]/responses/route");
const { GET: csvRoute } = await import("@app/api/forms/[viewId]/responses.csv/route");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";

let env: TestEnv;

const walk = (node: any, visit: (n: any) => void) => {
  if (node === null || node === undefined) return;
  visit(node);
  if (Array.isArray(node)) for (const child of node) walk(child, visit);
  else if (typeof node === "object" && node.props)
    for (const slot of ["children", "title", "description", "icon", "cover", "actions"])
      walk(node.props[slot], visit);
};
const hrefsOf = (tree: any): string[] => {
  const out: string[] = [];
  walk(tree, (n) => typeof n?.props?.href === "string" && out.push(n.props.href));
  return out;
};
const textsOf = (tree: any): string[] => {
  const out: string[] = [];
  walk(tree, (n) => typeof n === "string" && out.push(n));
  return out;
};

const rejection = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error as { digest?: string; message?: string };
  }
  return null;
};
const isNotFound = (error: { digest?: string } | null) =>
  !!error?.digest?.startsWith("NEXT_HTTP_ERROR_FALLBACK;404");

const setStatus = async (id: string, status: string) => {
  await env.DB.prepare("UPDATE workspace SET status = ? WHERE id = ?").bind(status, id).run();
  localClear();
};

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "beta" });
  await seedUser(env, "abe", "owner");
  await seedUser(env, "amy", "member");
  await seedUser(env, "agu", "guest");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "a-open");
  await seedTeamspace(env, "b-open", { workspaceId: B });
  signIn(null);
});

const publish = async (id: string, options: Record<string, unknown> = {}) => {
  const actor = id.startsWith("b-") ? "bea" : "abe";
  return publishPage(id, actor, options);
};

describe("public page urls", () => {
  beforeEach(async () => {
    await seedPage(env, "a-road", { teamspaceId: "a-open", title: "Roadmap", createdBy: "abe" });
    await seedPage(env, "b-road", {
      teamspaceId: "b-open",
      workspaceId: B,
      title: "Beta roadmap",
      createdBy: "bea",
    });
  });

  it("gives each workspace its own roadmap slug", async () => {
    expect((await publish("a-road", { slug: "roadmap" })).slug).toBe("roadmap");
    expect((await publish("b-road", { slug: "roadmap" })).slug).toBe("roadmap");
    const inA = await PublishedPage({ params: Promise.resolve({ ws: "easel", slug: "roadmap" }) });
    const inB = await PublishedPage({ params: Promise.resolve({ ws: "beta", slug: "roadmap" }) });
    expect(textsOf(inA)).toContain("Roadmap");
    expect(textsOf(inB)).toContain("Beta roadmap");
    expect(
      (await generateMetadata({ params: Promise.resolve({ ws: "beta", slug: "roadmap" }) })).title,
    ).toBe("Beta roadmap");
  });

  it("still suffixes clashes within one workspace", async () => {
    await seedPage(env, "a-road2", { teamspaceId: "a-open", title: "Roadmap", createdBy: "abe" });
    expect((await publish("a-road", { slug: "roadmap" })).slug).toBe("roadmap");
    expect((await publish("a-road2", { slug: "roadmap" })).slug).toBe("roadmap-2");
  });

  it("does not resolve a slug through another workspace", async () => {
    await publish("a-road", { slug: "only-a" });
    const error = await rejection(() =>
      PublishedPage({ params: Promise.resolve({ ws: "beta", slug: "only-a" }) }),
    );
    expect(isNotFound(error)).toBe(true);
  });

  it("redirects a legacy slug permanently and 404s an unknown one", async () => {
    await publish("a-road", { slug: "roadmap" });
    await env.DB.prepare("UPDATE published_pages SET legacy_slug = 'old-roadmap'").run();
    const redirect = await rejection(() =>
      LegacyPage({ params: Promise.resolve({ ws: "old-roadmap" }) }),
    );
    expect(redirect?.digest).toContain("NEXT_REDIRECT");
    expect(redirect?.digest).toContain("/p/easel/roadmap");
    expect(redirect?.digest).toContain(";308");
    expect(
      isNotFound(await rejection(() => LegacyPage({ params: Promise.resolve({ ws: "nope" }) }))),
    ).toBe(true);
    expect(
      isNotFound(await rejection(() => LegacyPage({ params: Promise.resolve({ ws: "roadmap" }) }))),
    ).toBe(true);
  });

  it("looks like a missing page when the workspace is not active", async () => {
    await publish("a-road", { slug: "roadmap" });
    await env.DB.prepare("UPDATE published_pages SET legacy_slug = 'old-roadmap'").run();
    for (const status of ["suspended", "deleted"]) {
      await setStatus(A, status);
      const params = Promise.resolve({ ws: "easel", slug: "roadmap" });
      expect(isNotFound(await rejection(() => PublishedPage({ params })))).toBe(true);
      expect((await generateMetadata({ params })).title).toBe("Not found");
      expect(
        isNotFound(
          await rejection(() => LegacyPage({ params: Promise.resolve({ ws: "old-roadmap" }) })),
        ),
      ).toBe(true);
    }
    await setStatus(A, "active");
    expect(
      textsOf(await PublishedPage({ params: Promise.resolve({ ws: "easel", slug: "roadmap" }) })),
    ).toContain("Roadmap");
  });

  it("links published children and keeps unpublished ones, titles included, off the page", async () => {
    await seedPage(env, "a-kid", {
      parentType: "page",
      parentId: "a-road",
      teamspaceId: "a-open",
      title: "Published kid",
    });
    await seedPage(env, "a-secret", {
      parentType: "page",
      parentId: "a-road",
      teamspaceId: "a-open",
      title: "Private kid",
    });
    await publish("a-road", { slug: "roadmap" });
    await publish("a-kid", { slug: "kid" });
    const tree = await PublishedPage({
      params: Promise.resolve({ ws: "easel", slug: "roadmap" }),
    });
    const hrefs = hrefsOf(tree);
    expect(hrefs).toEqual(["/p/easel/kid"]);
    expect(textsOf(tree)).not.toContain("Private kid");
  });

  it("returns the public path when publishing", async () => {
    expect(await publish("b-road", { slug: "plan" })).toEqual({
      slug: "plan",
      path: "/p/beta/plan",
    });
  });
});

describe("forms", () => {
  let databaseId: string;
  let viewId: string;
  let token: string;
  let titleId: string;
  let noteId: string;
  let secretId: string;

  const build = async (settings: Record<string, unknown> = {}) => {
    databaseId = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "a-open",
        title: "Intake",
        actorId: "abe",
      })
    ).databaseId;
    viewId = (await createView({ databaseId, layout: "form", actorId: "abe", name: "Intake" })).id;
    const props = await env.DB.prepare("SELECT id, type FROM properties WHERE database_id = ?")
      .bind(databaseId)
      .all<{ id: string; type: string }>();
    titleId = props.results.find((p) => p.type === "title")!.id;
    noteId = (await createProperty({ databaseId, name: "Note", type: "text", actorId: "abe" })).id;
    secretId = (
      await createProperty({ databaseId, name: "Internal", type: "text", actorId: "abe" })
    ).id;
    const document = [titleId, noteId].map((propertyId, i) => ({
      id: `q${i}`,
      type: "question",
      props: { propertyId },
      content: [],
      children: [],
    }));
    const form = await updateForm(viewId, {
      document,
      settings: {
        title: "Intake",
        requireLogin: false,
        hiddenDefaults: { [secretId]: "hush" },
        ...settings,
      },
    });
    token = form.publicToken;
    return form;
  };

  const pageOf = async (userId: string | null) => {
    signIn(userId);
    return PublicFormPage({
      params: Promise.resolve({ token }),
      searchParams: Promise.resolve({}),
    });
  };

  beforeEach(async () => {
    await build();
  });

  it("only exposes what the form asks", async () => {
    const access = await resolvePublicForm(token, null);
    if (access.state !== "ok") throw new Error(access.state);
    const ids = access.form.properties.map((p) => p.id).sort();
    expect(ids).toEqual([titleId, noteId].sort());
    const json = JSON.stringify(access.form);
    expect(json).not.toContain("hush");
    expect(json).not.toContain(secretId);
    expect(json).not.toContain(databaseId);
    expect(access.form.settings).not.toHaveProperty("hiddenDefaults");
    expect(access.form.settings).not.toHaveProperty("notifyDiscord");
    expect(access.form.settings).not.toHaveProperty("submitterPropertyId");
  });

  it("looks missing when the workspace is not active", async () => {
    await setStatus(A, "suspended");
    signIn(null);
    expect((await resolvePublicForm(token, null)).state).toBe("missing");
    const error = await rejection(() =>
      PublicFormPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }),
    );
    expect(isNotFound(error)).toBe(true);
    expect((await formMetadata({ params: Promise.resolve({ token }) })).title).toBe("Not found");
    await expect(submitForm({ token, answers: {}, ip: "1.1.1.1" })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("keeps requireLogin forms to active non-guest members", async () => {
    await updateForm(viewId, { settings: { requireLogin: true } });
    await seedUser(env, "carl", "member", { workspaceId: B });
    await seedMembership(env, A, "amy", "member", "suspended");
    await seedUser(env, "amy2", "member");

    expect((await resolvePublicForm(token, null)).state).toBe("signin");
    expect((await resolvePublicForm(token, "carl")).state).toBe("members_only");
    expect((await resolvePublicForm(token, "agu")).state).toBe("members_only");
    expect((await resolvePublicForm(token, "amy")).state).toBe("members_only");
    expect((await resolvePublicForm(token, "amy2")).state).toBe("ok");

    const outsider = await pageOf("carl");
    expect(textsOf(outsider).join(" ")).toContain("Only members of");
    await expect(
      submitForm({ token, answers: {}, userId: "carl", ip: "1.1.1.1" }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      submitForm({ token, answers: {}, userId: "agu", ip: "1.1.1.1" }),
    ).rejects.toMatchObject({ status: 403 });
    const ok = await submitForm({
      token,
      answers: { [titleId]: [{ type: "text", text: "hi", styles: {} }] },
      userId: "amy2",
      ip: "1.1.1.1",
    });
    expect(ok.pageId).toBeTruthy();
  });

  it("honours the workspace's anonymous forms setting", async () => {
    const row = await env.DB.prepare("SELECT settings_json FROM workspace WHERE id = ?")
      .bind(A)
      .first<{ settings_json: string }>();
    const settings = { ...JSON.parse(row!.settings_json), allowAnonymousForms: false };
    await env.DB.prepare("UPDATE workspace SET settings_json = ? WHERE id = ?")
      .bind(JSON.stringify(settings), A)
      .run();
    localClear();
    expect((await resolvePublicForm(token, null)).state).toBe("signin");
    await expect(submitForm({ token, answers: {}, ip: "2.2.2.2" })).rejects.toMatchObject({
      status: 403,
    });
  });

  it("stores hidden defaults on submissions without exposing them", async () => {
    const result = await submitForm({
      token,
      answers: { [titleId]: [{ type: "text", text: "hi", styles: {} }], [secretId]: "spoof" },
      ip: "3.3.3.3",
    });
    const stored = await env.DB.prepare("SELECT properties_cache_json FROM pages WHERE id = ?")
      .bind(result.pageId)
      .first<{ properties_cache_json: string }>();
    expect(stored!.properties_cache_json).toContain("hush");
    expect(stored!.properties_cache_json).not.toContain("spoof");
  });

  it("rate limits per form", async () => {
    const firstToken = token;
    const firstTitle = titleId;
    const second = await build();
    const answers = (id: string, text: string) => ({ [id]: [{ type: "text", text, styles: {} }] });
    for (let i = 0; i < 10; i++)
      await submitForm({
        token: second.publicToken,
        answers: answers(titleId, `r${i}`),
        ip: "9.9.9.9",
      });
    await expect(
      submitForm({ token: second.publicToken, answers: {}, ip: "9.9.9.9" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      submitForm({ token: firstToken, answers: answers(firstTitle, "other"), ip: "9.9.9.9" }),
    ).resolves.toBeTruthy();
  });

  it("needs edit on the form's database for responses", async () => {
    await submitForm({
      token,
      answers: { [titleId]: [{ type: "text", text: "hi", styles: {} }] },
      ip: "4.4.4.4",
    });
    for (const route of [responsesRoute, csvRoute]) {
      signIn("bea");
      expect((await call(route, { params: { viewId } })).status).toBe(404);
      signIn("agu");
      expect((await call(route, { params: { viewId } })).status).toBe(404);
      signIn("abe");
      expect((await call(route, { params: { viewId } })).status).toBe(200);
    }
  });
});
