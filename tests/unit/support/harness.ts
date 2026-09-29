import { localClear } from "@/server/cache/local";
import { type EaselEnv, setEnvOverride } from "@/server/cf";
import { type TestD1, createD1 } from "./d1";
import { setRequestHeaders } from "./next-headers";

export type SentJob = { body: any };

export type TestEnv = EaselEnv & {
  DB: TestD1 & D1Database;
  jobs: SentJob[];
  objects: Map<string, Uint8Array>;
};

function memoryBucket(objects: Map<string, Uint8Array>) {
  const toBytes = async (value: unknown): Promise<Uint8Array> => {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof value === "string") return new TextEncoder().encode(value);
    if (value && typeof (value as ReadableStream).getReader === "function")
      return new Uint8Array(await new Response(value as ReadableStream).arrayBuffer());
    return new Uint8Array();
  };
  const object = (key: string, bytes: Uint8Array) => ({
    key,
    size: bytes.byteLength,
    body: new Response(bytes as unknown as BodyInit).body,
    arrayBuffer: async () => bytes.slice().buffer,
    text: async () => new TextDecoder().decode(bytes),
  });
  return {
    async put(key: string, value: unknown) {
      objects.set(key, await toBytes(value));
      return { key };
    },
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes ? object(key, bytes) : null;
    },
    async head(key: string) {
      const bytes = objects.get(key);
      return bytes ? { key, size: bytes.byteLength } : null;
    },
    async delete(key: string | string[]) {
      for (const k of Array.isArray(key) ? key : [key]) objects.delete(k);
    },
  };
}

function memoryKv() {
  const store = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const value = store.get(key) ?? null;
      return value !== null && type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

export function installTestEnv(): TestEnv {
  const jobs: SentJob[] = [];
  const objects = new Map<string, Uint8Array>();
  const env = {
    DB: createD1(),
    FILES: memoryBucket(objects),
    SESSIONS: memoryKv(),
    CACHE: memoryKv(),
    JOBS: {
      async send(body: unknown) {
        jobs.push({ body });
      },
      async sendBatch(batch: { body: unknown }[]) {
        jobs.push(...batch);
      },
    },
    PAGE_DOC: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: async () => Response.json({ ok: true }) }),
    },
    APP_URL: "http://localhost",
    WORKSPACE_DISCORD_GUILD_ID: "0",
    CF_IMAGES_ENABLED: "false",
    SESSION_SECRET: "test-secret",
    E2E_TEST_MODE: "1",
    jobs,
    objects,
  } as unknown as TestEnv;
  setEnvOverride(env);
  localClear();
  signIn(null);
  return env;
}

export function signIn(userId: string | null): void {
  setRequestHeaders(userId ? { "x-easel-test-user": userId } : {});
  localClear();
}

const NOW = "2026-01-01T00:00:00.000Z";

export async function seedUser(
  env: TestEnv,
  id: string,
  role: "owner" | "admin" | "member" | "guest" = "member",
): Promise<string> {
  await env.DB.prepare(
    "INSERT INTO users (id, discord_id, username, role, discord_roles_json, color, disabled, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', '#000000', 0, ?, ?)",
  )
    .bind(id, `d-${id}`, id, role, NOW, NOW)
    .run();
  return id;
}

export async function seedTeamspace(
  env: TestEnv,
  id: string,
  options: {
    access?: "open" | "closed" | "private";
    defaultRole?: "editor" | "commenter" | "viewer";
    archived?: boolean;
    members?: Record<string, "owner" | "editor" | "commenter" | "viewer">;
  } = {},
): Promise<string> {
  await env.DB.prepare(
    "INSERT INTO teamspaces (id, name, access, default_role, archived, sort_index, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1024, ?, ?)",
  )
    .bind(
      id,
      id,
      options.access ?? "open",
      options.defaultRole ?? "editor",
      options.archived ? 1 : 0,
      NOW,
      NOW,
    )
    .run();
  for (const [userId, role] of Object.entries(options.members ?? {}))
    await env.DB.prepare(
      "INSERT INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(id, userId, role, NOW, NOW)
      .run();
  return id;
}

export async function seedPage(
  env: TestEnv,
  id: string,
  options: {
    parentType?: "teamspace" | "page" | "database" | "workspace_private";
    parentId?: string | null;
    teamspaceId?: string | null;
    databaseId?: string | null;
    createdBy?: string | null;
    kind?: "page" | "database";
    title?: string;
    icon?: unknown;
    archived?: boolean;
    template?: boolean;
    snapshot?: unknown[];
  } = {},
): Promise<string> {
  const parentType =
    options.parentType ?? (options.teamspaceId ? "teamspace" : "workspace_private");
  const parentId =
    options.parentId !== undefined
      ? options.parentId
      : parentType === "teamspace"
        ? (options.teamspaceId ?? null)
        : null;
  await env.DB.prepare(
    "INSERT INTO pages (id, kind, parent_type, parent_id, database_id, teamspace_id, title, icon_json, created_by, archived, sort_index, properties_cache_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1024, ?, ?, ?)",
  )
    .bind(
      id,
      options.kind ?? "page",
      parentType,
      parentId,
      options.databaseId ?? null,
      options.teamspaceId ?? null,
      options.title ?? id,
      options.icon ? JSON.stringify(options.icon) : null,
      options.createdBy ?? null,
      options.archived ? 1 : 0,
      JSON.stringify(options.template ? { __is_template: true } : {}),
      NOW,
      NOW,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO page_documents (page_id, snapshot_json, plain_text, snapshot_version, updated_at) VALUES (?, ?, '', '0', ?)",
  )
    .bind(id, JSON.stringify(options.snapshot ?? []), NOW)
    .run();
  return id;
}

export async function seedShare(
  env: TestEnv,
  pageId: string,
  subjectType: "user" | "teamspace" | "everyone" | "public",
  subjectId: string,
  role: "full" | "edit" | "comment" | "view",
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO page_shares (page_id, subject_type, subject_id, role, inherited, source_page_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
  )
    .bind(pageId, subjectType, subjectId, role, pageId, NOW, NOW)
    .run();
}

export async function rows<T = Record<string, unknown>>(
  env: TestEnv,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results;
}

type Handler = (request: Request, context: { params: Promise<any> }) => Promise<Response>;

export async function call(
  handler: Handler,
  options: {
    method?: string;
    path?: string;
    body?: unknown;
    form?: FormData;
    params?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: any; response: Response }> {
  const method = options.method ?? (options.body || options.form ? "POST" : "GET");
  const request = new Request(`http://localhost${options.path ?? "/"}`, {
    method,
    body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    headers: options.form ? undefined : { "content-type": "application/json" },
  });
  const response = await handler(request, { params: Promise.resolve(options.params ?? {}) });
  const text = await response.clone().text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  return { status: response.status, body, response };
}
