import { vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  seedMembership,
  seedUser,
  signIn,
} from "./support/harness";

export const MODEL = {
  id: "test/model",
  name: "Test model",
  provider: "test",
  providerName: "Test",
  contextLength: 100_000,
  maxOutput: null,
  promptPrice: 0,
  completionPrice: 0,
  imagePrice: null,
  free: true,
  tools: true,
  vision: false,
  reasoning: false,
  structured: true,
  imageOut: false,
};

export const USERS = {
  owner: "01TESTOWNER00000000000000A",
  admin: "01TESTADMIN00000000000000B",
  kit: "01TESTKIT0000000000000000C",
  ada: "01TESTADA0000000000000000D",
  guest: "01TESTGUEST0000000000000E",
};

/** A workspace with AI granted, a few people, and a fake OpenRouter key. */
export async function setupAi(
  env: TestEnv,
  options: { settings?: Record<string, unknown>; budget?: number | null } = {},
): Promise<void> {
  (env as unknown as Record<string, unknown>).OPENROUTER_API_KEY = "test-key";
  const have = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(USERS.owner).first();
  if (!have) {
    await seedUser(env, USERS.owner, "owner");
    await seedUser(env, USERS.admin, "admin");
    await seedUser(env, USERS.kit, "member");
    await seedUser(env, USERS.ada, "member");
    await seedUser(env, USERS.guest, "guest");
  }
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_ai (workspace_id, enabled, models_json, monthly_budget_micros, caps_json, settings_json, created_at, updated_at) VALUES (?, 1, ?, ?, '{}', ?, '2026-01-01', '2026-01-01')",
  )
    .bind(
      DEFAULT_WORKSPACE,
      JSON.stringify([MODEL, { ...MODEL, id: "test/other", name: "Other" }]),
      options.budget ?? null,
      JSON.stringify(options.settings ?? {}),
    )
    .run();
  signIn(USERS.owner);
}

export function freshEnv(): TestEnv {
  return installTestEnv();
}

export { seedMembership, signIn };

export const fakeUser = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: null,
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

export const spy = () => vi.fn();

export const baseConfig = () => ({
  toolsets: ["search", "read"],
  access: { scope: "creator", pageIds: [] as string[], teamspaceIds: [] as string[] },
  subAgentIds: [] as string[],
  connectionIds: [] as string[],
  skillIds: [] as string[],
  maxSteps: 8,
  starters: [] as string[],
});

let counter = 0;
/** Inserts an agent row directly, so a test can set up states the API would refuse. */
export async function insertAgent(
  env: TestEnv,
  over: {
    id?: string;
    name?: string;
    createdBy?: string;
    visibility?: "workspace" | "private";
    enabled?: boolean;
    config?: Partial<ReturnType<typeof baseConfig>> & Record<string, unknown>;
    triggers?: unknown[];
    nextRunAt?: string | null;
    workspaceId?: string;
    lastRunAt?: string | null;
  } = {},
): Promise<string> {
  const id = over.id ?? `01AGENT${String(++counter).padStart(19, "0")}`;
  await env.DB.prepare(
    "INSERT INTO ai_agents (id, workspace_id, name, description, icon, instructions, model, config_json, triggers_json, visibility, enabled, next_run_at, webhook_token_hash, created_by, archived, last_run_at, created_at, updated_at) VALUES (?, ?, ?, '', NULL, 'Do the thing.', NULL, ?, ?, ?, ?, ?, NULL, ?, 0, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
  )
    .bind(
      id,
      over.workspaceId ?? DEFAULT_WORKSPACE,
      over.name ?? id,
      JSON.stringify({ ...baseConfig(), ...(over.config ?? {}) }),
      JSON.stringify(over.triggers ?? []),
      over.visibility ?? "workspace",
      over.enabled === false ? 0 : 1,
      over.nextRunAt ?? null,
      over.createdBy ?? USERS.kit,
      over.lastRunAt ?? null,
    )
    .run();
  return id;
}
