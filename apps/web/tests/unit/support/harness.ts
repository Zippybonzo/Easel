import { localClear } from "@/server/cache/local";
import { type EaselEnv, setEnvOverride } from "@/server/cf";
import { clearLocalRateLimits } from "@/server/rate-limit";
import { type TestD1, createD1 } from "./d1";
import { setRequestCookies, setRequestHeaders } from "./next-headers";

const NOW = "2026-01-01T00:00:00.000Z";

export type SentJob = { body: any };

export type TestEnv = EaselEnv & {
  DB: TestD1 & D1Database;
  jobs: SentJob[];
  objects: Map<string, Uint8Array>;
};

export const objectAges = new Map<string, Date>();

function memoryBucket(objects: Map<string, Uint8Array>) {
  const toBytes = async (value: unknown): Promise<Uint8Array> => {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof value === "string") return new TextEncoder().encode(value);
    // Like R2, which only takes a stream whose length it knows up front (there is no
    // FixedLengthStream outside workerd, so no stream qualifies here).
    if (value && typeof (value as ReadableStream).getReader === "function")
      throw new TypeError("Provided readable stream must have a known length");
    return new Uint8Array();
  };
  const object = (key: string, bytes: Uint8Array, range?: { offset: number; length: number }) => {
    const served = range ? bytes.slice(range.offset, range.offset + range.length) : bytes;
    return {
      key,
      size: bytes.byteLength,
      range,
      body: new Response(served as unknown as BodyInit).body,
      arrayBuffer: async () => served.slice().buffer,
      text: async () => new TextDecoder().decode(served),
    };
  };
  const rangeOf = (header: string | null | undefined, size: number) => {
    const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
    if (!match || (!match[1] && !match[2])) return undefined;
    const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    return { offset, length: end - offset + 1 };
  };
  return {
    async put(key: string, value: unknown) {
      objects.set(key, await toBytes(value));
      return { key };
    },
    async get(key: string, options: { range?: Headers } = {}) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return object(key, bytes, rangeOf(options.range?.get("range"), bytes.byteLength));
    },
    async head(key: string) {
      const bytes = objects.get(key);
      return bytes ? { key, size: bytes.byteLength } : null;
    },
    async list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
      const keys = [...objects.keys()]
        .filter(
          (k) => k.startsWith(options.prefix ?? "") && (!options.cursor || k > options.cursor),
        )
        .sort();
      const limit = options.limit ?? 1000;
      const page = keys.slice(0, limit);
      return {
        objects: page.map((key) => ({
          key,
          size: objects.get(key)?.byteLength ?? 0,
          // Tests set a key's age through `objectAges`; anything else is long-settled.
          uploaded: objectAges.get(key) ?? new Date(0),
        })),
        truncated: keys.length > limit,
        cursor: page[page.length - 1],
      };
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
  objectAges.clear();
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
  clearLocalRateLimits();
  seedWorkspaceSync(env, DEFAULT_WORKSPACE, { isDefault: true, slug: "easel" });
  signIn(null);
  return env;
}

export const DEFAULT_WORKSPACE = "ws-default";

function seedWorkspaceSync(
  env: TestEnv,
  id: string,
  options: { isDefault?: boolean; slug?: string; status?: string; guildId?: string | null } = {},
): void {
  void env.DB.prepare(
    "INSERT INTO workspace (id, name, slug, settings_json, status, is_default, discord_guild_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      id,
      options.slug ?? id,
      JSON.stringify({
        versionRetention: { fullDays: 30, dailyDays: 90, weeklyDays: 365 },
        storageQuotaBytes: 10 * 1024 ** 3,
        perFileLimitBytes: 1024 ** 3,
        adminsSeePrivateTeamspaces: true,
        startWeekOn: 1,
        allowAnonymousForms: true,
      }),
      options.status ?? "active",
      options.isDefault ? 1 : 0,
      options.guildId ?? null,
      NOW,
      NOW,
    )
    .run();
  void env.DB.prepare(
    "INSERT INTO workspace_quotas (workspace_id, storage_bytes, per_file_bytes, max_pages, max_members, max_guests, guest_invites_per_day, exports_per_day, api_tokens_per_user, custom, created_at, updated_at) VALUES (?, ?, ?, 100000, 1000, 200, 50, 5, 10, 1, ?, ?)",
  )
    .bind(id, 10 * 1024 ** 3, 1024 ** 3, NOW, NOW)
    .run();
}

export async function seedWorkspace(
  env: TestEnv,
  id: string,
  options: { slug?: string; status?: string; guildId?: string | null } = {},
): Promise<string> {
  seedWorkspaceSync(env, id, options);
  localClear();
  return id;
}

export async function seedMembership(
  env: TestEnv,
  workspaceId: string,
  userId: string,
  role: "owner" | "admin" | "member" | "guest" = "member",
  status: "active" | "suspended" | "removed" = "active",
): Promise<void> {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, role, role_source, status, status_reason, source, discord_roles_json, joined_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)",
  )
    .bind(
      workspaceId,
      userId,
      role,
      role === "guest" ? "invite" : "legacy",
      status,
      status === "active" ? null : status === "removed" ? "removed_by_admin" : "legacy_disabled",
      role === "guest" ? "invite" : "discord",
      NOW,
      NOW,
      NOW,
    )
    .run();
  localClear();
}

export function signIn(userId: string | null): void {
  setRequestHeaders(userId ? { "x-easel-test-user": userId } : {});
  setRequestCookies({});
  localClear();
}

export async function seedUser(
  env: TestEnv,
  id: string,
  role: "owner" | "admin" | "member" | "guest" = "member",
  options: { workspaceId?: string | null } = {},
): Promise<string> {
  await env.DB.prepare(
    "INSERT INTO users (id, discord_id, username, role, discord_roles_json, color, disabled, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', '#000000', 0, ?, ?)",
  )
    .bind(id, `d-${id}`, id, role, NOW, NOW)
    .run();
  const workspaceId = options.workspaceId === undefined ? DEFAULT_WORKSPACE : options.workspaceId;
  if (workspaceId) await seedMembership(env, workspaceId, id, role);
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
    workspaceId?: string;
  } = {},
): Promise<string> {
  await env.DB.prepare(
    "INSERT INTO teamspaces (id, name, access, default_role, archived, sort_index, workspace_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1024, ?, ?, ?)",
  )
    .bind(
      id,
      id,
      options.access ?? "open",
      options.defaultRole ?? "editor",
      options.archived ? 1 : 0,
      options.workspaceId ?? DEFAULT_WORKSPACE,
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
    workspaceId?: string;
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
    "INSERT INTO pages (id, kind, parent_type, parent_id, database_id, teamspace_id, title, icon_json, created_by, archived, sort_index, properties_cache_json, workspace_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1024, ?, ?, ?, ?)",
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
      options.workspaceId ?? DEFAULT_WORKSPACE,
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
