import { type StarterKind, buildStarter, starterNeedsForm } from "@/bases/app-starters";
import {
  type AppDTO,
  type AppDef,
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type PublicApp,
  buildAppDef,
  canonical,
  capabilities,
  describePages,
  normaliseSettings,
} from "@/bases/apps";
import type { FormDTO } from "@/bases/forms";
import type { InterfaceDTO } from "@/bases/interfaces";
import { badRequest, notFound, rateLimited } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { AuthContext } from "@/server/auth/current-user";
import { boundWorkspaceId } from "@/server/auth/session";
import { env } from "@/server/cf";
import { first, run } from "@/server/db/client";
import { rateLimit } from "@/server/rate-limit";
import { getMembership, getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";
import type { AppContext } from "./app-runtime";
import { ensureForm, listForms, verifyTurnstile } from "./forms";
import { isUlid } from "./ident";
import { createInterface, listInterfaces } from "./interfaces";
import { type OpenBase, accessAtLeast, baseAccessFor, getBaseById, openBase } from "./registry";
import { fieldsOf } from "./schema";

export const MAX_APPS_PER_BASE = 20;
const TOKEN = /^ba_[0-9a-f]{32}$/;

type Row = {
  id: string;
  name: string;
  icon: string | null;
  position: number;
  settings: string;
  token: string;
  published: string | null;
  published_at: string | null;
  published_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const T = (open: OpenBase) => open.store.table("_apps");

const parseSettings = (raw: string | null): AppSettings => {
  try {
    return normaliseSettings(JSON.parse(raw || "{}"));
  } catch {
    return normaliseSettings(null);
  }
};

const cleanIcon = (icon: unknown): string | null =>
  typeof icon === "string" && icon.trim() ? icon.trim().slice(0, 16) : null;

const toDTO = (r: Row, dirty: boolean): AppDTO => ({
  id: r.id,
  name: r.name,
  icon: r.icon ?? null,
  position: Number(r.position),
  settings: parseSettings(r.settings),
  token: r.token,
  url: `${env().APP_URL}/a/${r.token}`,
  publishedAt: r.published ? r.published_at : null,
  dirty,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function rows(open: OpenBase): Promise<Row[]> {
  return open.store.all<Row>(`SELECT * FROM ${T(open)} ORDER BY position, created_at`);
}

export async function requireApp(open: OpenBase, appId: string): Promise<Row> {
  const row = isUlid(appId)
    ? await open.store.first<Row>(`SELECT * FROM ${T(open)} WHERE id = ?`, [appId])
    : null;
  if (!row) throw notFound("App not found");
  return row;
}

/** The app as its pages, forms and views stand right now: what Publish would store. */
function draftOf(
  open: OpenBase,
  row: Pick<Row, "id" | "name" | "icon">,
  pages: InterfaceDTO[],
  forms: FormDTO[],
): AppDef {
  return buildAppDef(
    { name: row.name, icon: row.icon ?? null },
    pages.filter((p) => p.appId === row.id),
    forms,
    open.schema.views,
    open.schema,
  );
}

export async function draftDef(open: OpenBase, row: Row): Promise<AppDef> {
  return draftOf(open, row, await listInterfaces(open, row.id), await listForms(open));
}

export async function listApps(open: OpenBase): Promise<{ apps: AppDTO[]; pages: InterfaceDTO[] }> {
  const [list, pages, forms] = await Promise.all([
    rows(open),
    listInterfaces(open),
    listForms(open),
  ]);
  return {
    apps: list.map((r) =>
      toDTO(r, !!r.published && canonical(draftOf(open, r, pages, forms)) !== r.published),
    ),
    pages,
  };
}

export async function getApp(open: OpenBase, appId: string): Promise<AppDTO> {
  const row = await requireApp(open, appId);
  return toDTO(row, !!row.published && canonical(await draftDef(open, row)) !== row.published);
}

async function insertApp(
  open: OpenBase,
  input: { name: string; icon?: string | null; settings?: AppSettings },
): Promise<string> {
  const id = newId();
  const token = `ba_${shortToken(16)}`;
  const now = nowIso();
  const last = await open.store.first<{ n: number; p: number | null }>(
    `SELECT COUNT(*) AS n, MAX(position) AS p FROM ${T(open)}`,
  );
  if (Number(last?.n ?? 0) >= MAX_APPS_PER_BASE)
    throw badRequest(`A base can have at most ${MAX_APPS_PER_BASE} apps`);
  await open.store.run(
    `INSERT INTO ${T(open)} (id, name, icon, position, settings, token, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.name.trim().slice(0, 120) || "Untitled app",
      cleanIcon(input.icon),
      Number(last?.p ?? 0) + 1,
      JSON.stringify(normaliseSettings(input.settings ?? DEFAULT_APP_SETTINGS)),
      token,
      open.userId,
      now,
      now,
    ],
  );
  await run(
    "INSERT INTO base_tokens (token, kind, workspace_id, base_id, target_id, created_at) VALUES (?, 'app', ?, ?, ?, ?)",
    [token, open.base.workspaceId, open.base.id, id, now],
  );
  return id;
}

/** The app a page joins when none is named: the base's first, made if there is none. */
export async function defaultAppId(open: OpenBase): Promise<string> {
  const existing = await open.store.first<{ id: string }>(
    `SELECT id FROM ${T(open)} ORDER BY position, created_at LIMIT 1`,
  );
  return existing?.id ?? insertApp(open, { name: open.base.name });
}

/**
 * Interface pages made before apps existed have no app. They become the base's first app,
 * unpublished and view-only until someone decides otherwise. Safe to repeat.
 */
export async function adoptLoosePages(open: OpenBase): Promise<void> {
  const pages = open.store.table("_interfaces");
  const loose = await open.store.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${pages} WHERE app_id IS NULL`,
  );
  if (!Number(loose?.n ?? 0)) return;
  const existing = await open.store.first<{ id: string }>(
    `SELECT id FROM ${T(open)} ORDER BY position, created_at LIMIT 1`,
  );
  const appId =
    existing?.id ??
    (await insertApp(open, {
      name: open.base.name,
      settings: { access: "members", permission: "view", rowScope: "all" },
    }));
  await open.store.run(`UPDATE ${pages} SET app_id = ? WHERE app_id IS NULL`, [appId]);
}

export async function touchApp(open: OpenBase, appId: string): Promise<void> {
  await open.store.run(`UPDATE ${T(open)} SET updated_at = ? WHERE id = ?`, [nowIso(), appId]);
}

/**
 * Creates an app. With a starter it arrives complete: its pages are generated from the table
 * it is for, and a form is made for the table when the starter adds records and none exists.
 */
export async function createApp(
  open: OpenBase,
  input: { name?: string; starter?: { kind: StarterKind; tableId?: string | null } },
): Promise<{ app: AppDTO; pages: InterfaceDTO[] }> {
  const kind = input.starter?.kind ?? "blank";
  const tables = [...open.schema.tables].sort((a, b) => a.position - b.position);
  const table =
    kind === "blank"
      ? null
      : (tables.find((t) => t.id === input.starter?.tableId) ?? tables[0] ?? null);
  if (input.starter?.tableId && kind !== "blank" && table?.id !== input.starter.tableId)
    throw notFound("Table not found");
  const form = table && starterNeedsForm(kind) ? await ensureForm(open, table.id) : null;
  const plan = buildStarter(kind, {
    table,
    fields: table ? fieldsOf(open.schema, table.id) : [],
    formId: form?.id ?? null,
    baseName: open.base.name,
    newId,
  });
  const appId = await insertApp(open, {
    name: input.name?.trim() || plan.name,
    icon: plan.icon,
    settings: plan.settings,
  });
  const pages: InterfaceDTO[] = [];
  for (const page of plan.pages)
    pages.push(await createInterface(open, page.name, page.layout, { appId, id: page.id }));
  return { app: await getApp(open, appId), pages };
}

export async function updateApp(
  open: OpenBase,
  appId: string,
  patch: {
    name?: string;
    icon?: string | null;
    settings?: Partial<AppSettings>;
    position?: number;
    /** Page ids in their new order. */
    pageOrder?: string[];
  },
): Promise<AppDTO> {
  const row = await requireApp(open, appId);
  const settings = normaliseSettings({ ...parseSettings(row.settings), ...(patch.settings ?? {}) });
  await open.store.run(
    `UPDATE ${T(open)} SET name = ?, icon = ?, settings = ?, position = ?, updated_at = ? WHERE id = ?`,
    [
      patch.name?.trim().slice(0, 120) || row.name,
      patch.icon === undefined ? row.icon : cleanIcon(patch.icon),
      JSON.stringify(settings),
      patch.position ?? row.position,
      nowIso(),
      appId,
    ],
  );
  if (patch.pageOrder?.length) {
    const own = new Set((await listInterfaces(open, appId)).map((p) => p.id));
    await open.store.batch(
      patch.pageOrder
        .filter((id) => own.has(id))
        .map((id, i) => ({
          sql: `UPDATE ${open.store.table("_interfaces")} SET position = ? WHERE id = ? AND app_id = ?`,
          params: [i + 1, id, appId],
        })),
    );
  }
  return getApp(open, appId);
}

export async function deleteApp(open: OpenBase, appId: string): Promise<void> {
  const row = await requireApp(open, appId);
  await open.store.batch([
    {
      sql: `DELETE FROM ${open.store.table("_interfaces")} WHERE app_id = ?`,
      params: [appId],
    },
    { sql: `DELETE FROM ${T(open)} WHERE id = ?`, params: [appId] },
  ]);
  await run("DELETE FROM base_tokens WHERE token = ? AND workspace_id = ?", [
    row.token,
    open.base.workspaceId,
  ]);
}

/**
 * Publishing copies the app as it stands (its pages, the forms they use, the filters of the
 * views they read) into the app's row. Visitors are served from that copy alone, so editing a
 * page, a form or a view changes nothing for them until someone publishes again.
 */
export async function publishApp(open: OpenBase, appId: string): Promise<AppDTO> {
  const row = await requireApp(open, appId);
  const def = await draftDef(open, row);
  if (!def.pages.length) throw badRequest("Add a page before publishing");
  await open.store.run(
    `UPDATE ${T(open)} SET published = ?, published_at = ?, published_by = ?, updated_at = ? WHERE id = ?`,
    [canonical(def), nowIso(), open.userId, nowIso(), appId],
  );
  return getApp(open, appId);
}

/** Takes the app offline. Its link keeps its address and works again once republished. */
export async function unpublishApp(open: OpenBase, appId: string): Promise<AppDTO> {
  await requireApp(open, appId);
  await open.store.run(
    `UPDATE ${T(open)} SET published = NULL, published_at = NULL, published_by = NULL, updated_at = ? WHERE id = ?`,
    [nowIso(), appId],
  );
  return getApp(open, appId);
}

// ---------------------------------------------------------------- serving

const viewerName = (auth: AuthContext | null) =>
  auth ? auth.user.globalName || auth.user.username : null;

export function toPublicApp(
  ctx: AppContext,
  meta: { workspaceName: string; viewerName: string | null },
): PublicApp {
  return {
    name: ctx.def.name,
    icon: ctx.def.icon,
    pages: describePages(ctx.def, ctx.open.schema),
    can: ctx.can,
    viewer: { signedIn: !!ctx.viewer.userId, name: meta.viewerName },
    ownOnly: !!ctx.ownerId,
    preview: ctx.mode === "draft",
    workspaceName: meta.workspaceName,
    turnstileSiteKey:
      ctx.mode === "published" && !ctx.viewer.userId && (ctx.can.submit || ctx.can.edit)
        ? (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null)
        : null,
  };
}

/**
 * The builder's preview: the app's pages as they stand, for someone who can open the base.
 * What they may do follows their access to the base, not the app's own settings.
 */
export async function draftContext(open: OpenBase, appId: string): Promise<AppContext> {
  const row = await requireApp(open, appId);
  const writes = accessAtLeast(open.access, "edit");
  return {
    open,
    appId: row.id,
    def: await draftDef(open, row),
    can: { submit: writes, edit: writes },
    ownerId: null,
    viewer: { userId: open.userId, member: true },
    mode: "draft",
  };
}

export type PublishedApp =
  | { state: "missing" }
  | { state: "signin"; name: string; icon: string | null; reason: "access" | "own" }
  | { state: "members_only"; name: string; icon: string | null; workspaceName: string }
  | { state: "open"; ctx: AppContext; app: PublicApp };

/**
 * Finds a published app by its token and decides whether this visitor may open it. Every
 * request to a published app starts here: the token must be one this server issued, its base
 * must be live and its workspace usable, the app must be published, and the visitor must fit
 * the app's access setting. Unpublished and unknown tokens are told apart from nothing.
 */
export async function resolvePublishedApp(
  token: string,
  auth: AuthContext | null,
): Promise<PublishedApp> {
  if (!TOKEN.test(token)) return { state: "missing" };
  const found = await first<{ base_id: string; target_id: string; workspace_id: string }>(
    "SELECT base_id, target_id, workspace_id FROM base_tokens WHERE token = ? AND kind = 'app'",
    [token],
  );
  if (!found) return { state: "missing" };
  const base = await getBaseById(found.base_id);
  const ws = base ? await getWorkspaceById(base.workspaceId) : null;
  if (!base || base.deletedAt || base.workspaceId !== found.workspace_id || !ws || !isUsable(ws))
    return { state: "missing" };
  // An API token or an inspect session bound to another workspace is nobody here.
  const bound = auth ? boundWorkspaceId(auth.user) : null;
  const user = auth && (!bound || bound === base.workspaceId) ? auth.user : null;
  const userId = user?.id ?? null;
  const open = await openBase(base, "read", userId);
  const row = await open.store.first<Row>(`SELECT * FROM ${T(open)} WHERE id = ?`, [
    found.target_id,
  ]);
  if (!row || row.token !== token || !row.published) return { state: "missing" };
  let def: AppDef;
  try {
    def = JSON.parse(row.published) as AppDef;
  } catch {
    return { state: "missing" };
  }
  const settings = parseSettings(row.settings);
  const membership = userId ? await getMembership(base.workspaceId, userId) : null;
  const member = membership?.status === "active" && membership.role !== "guest";
  const shell = { name: def.name, icon: def.icon };
  if (settings.access !== "link" && !userId) return { state: "signin", ...shell, reason: "access" };
  if (settings.access === "members" && !member)
    return { state: "members_only", ...shell, workspaceName: ws.name };
  // "Their own records" needs to know who is asking.
  if (settings.rowScope === "own" && !userId) return { state: "signin", ...shell, reason: "own" };
  const can = capabilities(settings.permission);
  // A workspace that has turned anonymous form responses off takes no anonymous writes at all.
  if (!userId && ws.settingsJson?.allowAnonymousForms === false) {
    can.submit = false;
    can.edit = false;
  }
  const ctx: AppContext = {
    open,
    appId: row.id,
    def,
    can,
    ownerId: settings.rowScope === "own" ? userId : null,
    viewer: { userId, member: !!member },
    mode: "published",
  };
  return {
    state: "open",
    ctx,
    app: toPublicApp(ctx, { workspaceName: ws.name, viewerName: viewerName(user ? auth : null) }),
  };
}

/**
 * The draft behind an app's address, for the builder's "Preview" tab. Only someone who can
 * open the base gets it; to anyone else the preview does not exist.
 */
export async function resolvePreviewApp(
  token: string,
  auth: AuthContext | null,
): Promise<{ ctx: AppContext; app: PublicApp; baseId: string } | null> {
  if (!auth || !TOKEN.test(token)) return null;
  const found = await first<{ base_id: string; target_id: string; workspace_id: string }>(
    "SELECT base_id, target_id, workspace_id FROM base_tokens WHERE token = ? AND kind = 'app'",
    [token],
  );
  const base = found ? await getBaseById(found.base_id) : null;
  if (!found || !base || base.deletedAt || base.workspaceId !== found.workspace_id) return null;
  const access = await baseAccessFor(auth.user, base);
  if (access === "none") return null;
  const open = await openBase(base, access, auth.user.id);
  const ctx = await draftContext(open, found.target_id).catch(() => null);
  if (!ctx) return null;
  const ws = await getWorkspaceById(base.workspaceId);
  return {
    ctx,
    baseId: base.id,
    app: toPublicApp(ctx, { workspaceName: ws?.name ?? "", viewerName: viewerName(auth) }),
  };
}

/** Reads are cheap but not free: a per-visitor ceiling keeps a scraper from hammering a base. */
export async function guardRead(ctx: AppContext, ip: string | null): Promise<void> {
  const { userId } = ctx.viewer;
  const res = userId
    ? await rateLimit(`app-read-user:${ctx.appId}:${userId}`, 600, 60)
    : await rateLimit(`app-read:${ctx.appId}:${ip ?? "unknown"}`, 240, 60);
  if (!res.ok) throw rateLimited("Too many requests. Wait a minute and try again.");
}

/**
 * Writes are limited the way form submissions are: a shared, exact counter per address for
 * people who are not signed in (plus Turnstile when the server has it set up), and a looser
 * one per person for those who are.
 */
export async function guardWrite(
  ctx: AppContext,
  input: { ip: string | null; turnstileToken?: string | null },
): Promise<void> {
  const { userId } = ctx.viewer;
  const res = userId
    ? await rateLimit(`app-write-user:${ctx.appId}:${userId}`, 60, 60)
    : await rateLimit(`app-write:${ctx.appId}:${input.ip ?? "unknown"}`, 10, 60, {
        durable: true,
      });
  if (!res.ok) throw rateLimited("Too many changes. Wait a minute and try again.");
  if (userId || ctx.mode !== "published") return;
  const secret = env().TURNSTILE_SECRET_KEY;
  if (secret && !(await verifyTurnstile(secret, input.turnstileToken ?? "", input.ip)))
    throw badRequest("Verification failed. Try again.");
}
