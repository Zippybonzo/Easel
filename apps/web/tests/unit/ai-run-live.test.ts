import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WORKSPACE, type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { threadRunLive, threadRunRecorded } = await import("@/server/ai/run-live");

let env: TestEnv;
let objectAsked: string[] = [];
let objectSays = false;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

async function run(id: string, threadId: string, status: string, startedAt: string) {
  await env.DB.prepare(
    "INSERT INTO ai_runs (id, workspace_id, thread_id, user_id, trigger, status, model, steps, started_at) VALUES (?, ?, ?, 'kit', 'chat', ?, 'm', 0, ?)",
  )
    .bind(id, DEFAULT_WORKSPACE, threadId, status, startedAt)
    .run();
}

/** A pretend AGENT_RUN namespace that records which conversations' objects were woken. */
function withObjects() {
  (env as unknown as Record<string, unknown>).AGENT_RUN = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async () => {
        objectAsked.push(name);
        return Response.json({ running: objectSays });
      },
    }),
  };
}

beforeEach(async () => {
  env = installTestEnv();
  objectAsked = [];
  objectSays = false;
  await seedUser(env, "kit", "member");
});

describe("whether a conversation is answering", () => {
  it("is answered by D1 alone when nothing is running, without waking the object", async () => {
    withObjects();
    await run("r1", "t1", "done", ago(1));
    await run("r2", "t2", "running", ago(1));
    expect(await threadRunLive(DEFAULT_WORKSPACE, "t1")).toBe(false);
    expect(await threadRunLive(DEFAULT_WORKSPACE, "nothing-ever-ran")).toBe(false);
    expect(objectAsked).toEqual([]);
  });

  it("asks the object to confirm a run D1 knows about, and believes it", async () => {
    withObjects();
    await run("r1", "t1", "running", ago(2));
    objectSays = true;
    expect(await threadRunLive(DEFAULT_WORKSPACE, "t1")).toBe(true);
    // An object evicted mid-run leaves its row saying running; the object knows better.
    objectSays = false;
    expect(await threadRunLive(DEFAULT_WORKSPACE, "t1")).toBe(false);
    expect(objectAsked).toEqual(["thread:t1", "thread:t1"]);
  });

  it("treats a row that has said running for longer than any run lasts as dead", async () => {
    await run("r1", "t1", "running", ago(45));
    expect(await threadRunRecorded(DEFAULT_WORKSPACE, "t1")).toBe(false);
    await run("r2", "t1", "running", ago(5));
    expect(await threadRunRecorded(DEFAULT_WORKSPACE, "t1")).toBe(true);
  });

  it("goes by D1 when there is no object binding at all", async () => {
    await run("r1", "t1", "running", ago(1));
    expect(await threadRunLive(DEFAULT_WORKSPACE, "t1")).toBe(true);
    expect(await threadRunLive("another-workspace", "t1")).toBe(false);
  });
});

describe("how a run is shown", () => {
  it("shows a run still marked running past the longest a run can last as stopped", async () => {
    const { effectiveRunStatus } = await import("@/server/ai/run-live");
    expect(effectiveRunStatus({ status: "running", started_at: ago(5), error: null })).toEqual({
      status: "running",
      error: null,
    });
    const stuck = effectiveRunStatus({ status: "running", started_at: ago(45), error: null });
    expect(stuck.status).toBe("error");
    expect(stuck.error).toMatch(/stopped before it finished/);
    expect(effectiveRunStatus({ status: "done", started_at: ago(400), error: null }).status).toBe(
      "done",
    );
  });
});
