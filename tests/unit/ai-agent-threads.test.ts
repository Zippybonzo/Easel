import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeOpenRouter, grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const threads = await import("@app/api/ai/threads/route");
const thread = await import("@app/api/ai/threads/[threadId]/route");
const messages = await import("@app/api/ai/threads/[threadId]/messages/route");
const unread = await import("@app/api/ai/threads/unread/route");
const skills = await import("@app/api/ai/skills/route");
const skill = await import("@app/api/ai/skills/[skillId]/route");
const ask = await import("@app/api/ai/ask/route");
const { postAgentMessage } = await import("@/server/ai/threads");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;

async function send(threadId: string, prompt: string) {
  const res = await call(messages.POST, {
    method: "POST",
    params: { threadId },
    body: { prompt },
  });
  return res;
}

const events = (body: string) =>
  body
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => JSON.parse(l.slice(5)));

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada", "member");
  await seedUser(env, "kit", "member");
  await seedUser(env, "boss", "admin");
  await grantAi(env, DEFAULT_WORKSPACE, {});
  localClear();
});

afterEach(() => vi.unstubAllGlobals());

describe("conversations", () => {
  it("creates a thread on the first message, streams it, and restores it", async () => {
    fakeOpenRouter([{ text: "Hello there." }], { oneShot: "Greeting" });
    signIn("ada");
    const res = await send("new", "Say hello");
    expect(res.status).toBe(200);
    const stream = events(res.body);
    const meta = stream[0];
    expect(meta).toMatchObject({ t: "meta" });
    expect(meta.threadId).toBeTruthy();
    expect(stream.some((e) => e.t === "done")).toBe(true);
    expect(stream.find((e) => e.t === "meta" && e.title)?.title).toBe("Greeting");

    const got = await call(thread.GET, { params: { threadId: meta.threadId } });
    expect(got.status).toBe(200);
    expect(got.body.thread.title).toBe("Greeting");
    expect(got.body.messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
    expect(got.body.messages[1].turn.parts[0]).toEqual({ type: "text", text: "Hello there." });

    const list = await call(threads.GET, { path: "/api/ai/threads" });
    expect(list.body.threads.map((t: any) => t.id)).toEqual([meta.threadId]);
  });

  it("is private to its owner: another member and an admin both get 404", async () => {
    fakeOpenRouter([{ text: "Private answer." }], { oneShot: "Title" });
    signIn("ada");
    const { threadId } = events((await send("new", "my secret")).body)[0];

    for (const other of ["kit", "boss"]) {
      signIn(other);
      expect((await call(thread.GET, { params: { threadId } })).status).toBe(404);
      expect(
        (await call(thread.PATCH, { method: "PATCH", params: { threadId }, body: { title: "x" } }))
          .status,
      ).toBe(404);
      expect((await call(thread.DELETE, { method: "DELETE", params: { threadId } })).status).toBe(
        404,
      );
      expect((await send(threadId, "let me in")).status).toBe(404);
      const list = await call(threads.GET, { path: "/api/ai/threads" });
      expect(list.body.threads).toEqual([]);
    }
  });

  it("refuses every route when AI is off", async () => {
    await env.DB.prepare("UPDATE workspace_ai SET enabled = 0").run();
    localClear();
    signIn("ada");
    expect((await call(threads.GET, { path: "/api/ai/threads" })).status).toBe(503);
    expect((await send("new", "hi")).status).toBe(503);
    expect((await call(skills.GET)).status).toBe(503);
    expect(
      (await call(ask.POST, { method: "POST", body: { question: "what is the plan?" } })).status,
    ).toBe(503);
    expect((await call(unread.GET)).body).toEqual({ count: 0, agents: {} });
  });

  it("delivers agent messages as unread, cleared when opened", async () => {
    await env.DB.prepare(
      "INSERT INTO ai_agents (id, workspace_id, name, config_json, created_by, created_at, updated_at) VALUES ('ag1', ?, 'Standup bot', '{}', 'boss', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const first = await postAgentMessage({
      workspaceId: DEFAULT_WORKSPACE,
      agentId: "ag1",
      userId: "ada",
      text: "Morning! Two tasks are overdue.",
    });
    const second = await postAgentMessage({
      workspaceId: DEFAULT_WORKSPACE,
      agentId: "ag1",
      userId: "ada",
      text: "And one more thing.",
    });
    expect(second.threadId).toBe(first.threadId);
    signIn("ada");
    expect((await call(unread.GET)).body).toEqual({ count: 2, agents: { ag1: 2 } });
    const opened = await call(thread.GET, { params: { threadId: first.threadId } });
    expect(opened.body.agent).toMatchObject({ id: "ag1", name: "Standup bot" });
    expect(opened.body.messages).toHaveLength(2);
    expect((await call(unread.GET)).body).toEqual({ count: 0, agents: {} });
    signIn("kit");
    expect((await call(unread.GET)).body).toEqual({ count: 0, agents: {} });
  });

  it("opens on the newest messages, and reads earlier pages on request", async () => {
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, kind, title, last_message_at, created_at, updated_at) VALUES ('long', ?, 'ada', 'chat', 'Long', '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const insert = env.DB.prepare(
      "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES (?, 'long', ?, ?, ?, '[]', '2026-01-01')",
    );
    const batch = [];
    for (let i = 0; i < 205; i++) {
      const role = i % 2 ? "assistant" : "user";
      const turn = role === "user" ? { text: `q${i}` } : { parts: [], cites: [] };
      batch.push(
        insert.bind(
          `m${String(i).padStart(3, "0")}`,
          DEFAULT_WORKSPACE,
          role,
          JSON.stringify([turn]),
        ),
      );
    }
    await env.DB.batch(batch);
    signIn("ada");
    const opened = await call(thread.GET, { params: { threadId: "long" } });
    const ids: string[] = opened.body.messages.map((m: { id: string }) => m.id);
    expect(ids.at(-1)).toBe("m204");
    expect(opened.body.hasEarlier).toBe(true);
    // A page starts on a question, never on an answer cut off from it.
    expect(opened.body.messages[0].role).toBe("user");
    const earlier = await call(thread.GET, {
      params: { threadId: "long" },
      path: `/?before=${ids[0]}`,
    });
    const earlierIds: string[] = earlier.body.messages.map((m: { id: string }) => m.id);
    expect(earlierIds[0]).toBe("m000");
    expect(earlierIds.at(-1)! < ids[0]!).toBe(true);
    expect(earlier.body.hasEarlier).toBe(false);
    expect(new Set([...earlierIds, ...ids]).size).toBe(205);
  });

  it("never reads a quiet run back to the model", async () => {
    const { threadHistory } = await import("@/server/ai/threads");
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, kind, title, last_message_at, created_at, updated_at) VALUES ('t1', ?, 'ada', 'agent', 'Bot', '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const rowsToAdd: [string, string, unknown[]][] = [
      ["m1", "user", [{ role: "user", content: "Plan the launch" }]],
      ["m2", "assistant", [{ role: "assistant", content: "Here's the plan." }]],
      ["m3", "user", []],
      ["m4", "assistant", []],
    ];
    for (const [id, role, context] of rowsToAdd)
      await env.DB.prepare(
        "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES (?, 't1', ?, ?, '[]', ?, '2026-01-01')",
      )
        .bind(id, DEFAULT_WORKSPACE, role, JSON.stringify(context))
        .run();
    const history = await threadHistory("t1");
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("deletes a conversation for good", async () => {
    fakeOpenRouter([{ text: "Ok." }], { oneShot: "T" });
    signIn("ada");
    const { threadId } = events((await send("new", "x")).body)[0];
    expect((await call(thread.DELETE, { method: "DELETE", params: { threadId } })).status).toBe(
      200,
    );
    expect(await rows(env, "SELECT id FROM ai_messages WHERE thread_id = ?", [threadId])).toEqual(
      [],
    );
  });
});

describe("skills", () => {
  it("keeps private skills private and shares shared ones", async () => {
    signIn("ada");
    const mine = await call(skills.POST, {
      method: "POST",
      body: { name: "Mine", description: "", instructions: "Do it my way" },
    });
    expect(mine.status).toBe(201);
    const shared = await call(skills.POST, {
      method: "POST",
      body: { name: "Team", description: "", instructions: "Do it our way", shared: true },
    });
    expect(shared.status).toBe(201);

    signIn("kit");
    const seen = await call(skills.GET);
    expect(seen.body.skills.map((s: any) => s.name)).toEqual(["Team"]);
    expect(seen.body.skills[0]).toMatchObject({ mine: false, canEdit: false });
    expect((await call(skill.GET, { params: { skillId: mine.body.skill.id } })).status).toBe(404);
    expect(
      (
        await call(skill.PATCH, {
          method: "PATCH",
          params: { skillId: shared.body.skill.id },
          body: { name: "Hijacked" },
        })
      ).status,
    ).toBe(403);

    // A workspace admin may tidy a shared skill, but never sees a private one.
    signIn("boss");
    expect((await call(skill.GET, { params: { skillId: mine.body.skill.id } })).status).toBe(404);
    expect(
      (
        await call(skill.PATCH, {
          method: "PATCH",
          params: { skillId: shared.body.skill.id },
          body: { description: "Clearer" },
        })
      ).status,
    ).toBe(200);
  });

  it("only lets builders share when building is limited to admins", async () => {
    await grantAi(env, DEFAULT_WORKSPACE, { access: { build: "admins" } });
    localClear();
    signIn("kit");
    const res = await call(skills.POST, {
      method: "POST",
      body: { name: "Team", instructions: "x", shared: true },
    });
    expect(res.status).toBe(403);
    const privately = await call(skills.POST, {
      method: "POST",
      body: { name: "Mine", instructions: "x" },
    });
    expect(privately.status).toBe(201);
  });
});
