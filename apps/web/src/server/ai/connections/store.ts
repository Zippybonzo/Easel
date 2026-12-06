import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { localDeletePrefix } from "../../cache/local";
import { db, first } from "../../db/client";
import {
  type AiConnectionConfig,
  type AiConnectionTool,
  aiAgents,
  aiConnections,
} from "../../db/schema";
import type { WorkspaceContext } from "../../tenancy/context";
import { roleAtLeast } from "../../tenancy/membership";
import { type ResolvedAi, requireAi, requireBuilder } from "../config";
import { McpClient, McpError, validateMcpUrl } from "../mcp/client";
import { openSecret, sealSecret, secretHint } from "../secrets";
import { callHttpTool } from "./http-tool";
import { presetById } from "./presets";
import { type ConnectionTarget, authHeaders } from "./target";

export type ConnectionRow = typeof aiConnections.$inferSelect;
type Caller = Pick<WorkspaceContext, "workspace" | "user" | "role">;

export const MAX_CONNECTIONS = 50;
/// A server with more tools than this starts with the surplus switched off: every enabled tool is
/// paid for in tokens on every step of every run.
export const DEFAULT_TOOL_LIMIT = 30;

const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "accept",
  "connection",
  "transfer-encoding",
  "mcp-session-id",
  "mcp-protocol-version",
  "cookie",
  "set-cookie",
]);

const toolName = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,64}$/, "Use letters, numbers, dashes and underscores");

export const httpToolSchema = z.object({
  name: toolName,
  description: z.string().trim().min(1, "Say what the tool does").max(1000),
  method: z.enum(["GET", "POST"]),
  inputSchema: z
    .record(z.string(), z.unknown())
    .refine(
      (s) => s.type === "object",
      'The input schema must be an object schema ("type": "object")',
    )
    .refine((s) => JSON.stringify(s).length <= 8000, "The input schema is too large"),
  readOnly: z.boolean().optional(),
});

const credentialFields = {
  token: z.string().max(4000).optional(),
  authHeader: z
    .string()
    .regex(HEADER_NAME, "That isn’t a valid header name")
    .refine((h) => !BLOCKED_HEADERS.has(h.toLowerCase()), "That header can’t carry a credential")
    .optional(),
  authScheme: z.enum(["bearer", "raw"]).optional(),
};

const base = z.object({
  kind: z.enum(["mcp", "http"]),
  preset: z.string().max(40).nullable().optional(),
  name: z.string().trim().min(1, "Give the connection a name").max(60),
  url: z.string().trim().min(1, "Enter the address").max(2000),
  scope: z.enum(["workspace", "personal"]).default("workspace"),
  tool: httpToolSchema.optional(),
  ...credentialFields,
});

const withHttpCheck = <T extends z.ZodTypeAny>(s: T) =>
  s.superRefine((v: any, ctx) => {
    if (v.kind === "http" && !v.tool)
      ctx.addIssue({ code: "custom", path: ["tool"], message: "Describe the tool" });
  });

export const connectionInputSchema = withHttpCheck(base);
export type ConnectionInput = z.infer<typeof base>;

export const connectionPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    url: z.string().trim().min(1).max(2000),
    enabled: z.boolean(),
    disabledTools: z.array(z.string().min(1).max(128)).max(200),
    /** Replaces the saved credential. An empty string removes it. */
    token: z.string().max(4000),
    authHeader: credentialFields.authHeader,
    authScheme: credentialFields.authScheme,
    tool: httpToolSchema,
    /** Marks a tool as safe to run without write permission, overriding what the server said. */
    readOnlyTools: z.array(z.string().min(1).max(128)).max(200),
  })
  .partial()
  .strict();
export type ConnectionPatch = z.infer<typeof connectionPatchSchema>;

export const testInputSchema = withHttpCheck(
  base.omit({ scope: true }).extend({ connectionId: z.string().max(64).optional() }),
);

// ---------------------------------------------------------------------------------------------
// DTO: the credential never leaves the server, only a hint of which one is saved.

export type ConnectionToolDTO = {
  name: string;
  description: string;
  readOnly: boolean;
  enabled: boolean;
};

export type ConnectionDTO = {
  id: string;
  kind: "mcp" | "http";
  preset: string | null;
  name: string;
  scope: "workspace" | "personal";
  enabled: boolean;
  status: "ok" | "error" | "unchecked";
  statusDetail: string | null;
  lastCheckedAt: string | null;
  secretHint: string | null;
  authHeader: string | null;
  authScheme: "bearer" | "raw";
  /** Only for people who can edit it. */
  url: string | null;
  tool: AiConnectionConfig["tool"] | null;
  tools: ConnectionToolDTO[];
  canEdit: boolean;
  createdBy: string;
  createdAt: string;
};

export function canEditConnection(
  row: ConnectionRow,
  ctx: Pick<Caller, "user" | "role">,
  ai: ResolvedAi,
): boolean {
  if (row.ownerId) return row.ownerId === ctx.user.id;
  return ai.canBuild && (row.createdBy === ctx.user.id || roleAtLeast(ctx.role, "admin"));
}

export function toConnectionDTO(
  row: ConnectionRow,
  ctx: Pick<Caller, "user" | "role">,
  ai: ResolvedAi,
): ConnectionDTO {
  const config = row.configJson ?? {};
  const disabled = new Set(config.disabledTools ?? []);
  const canEdit = canEditConnection(row, ctx, ai);
  return {
    id: row.id,
    kind: row.kind,
    preset: row.preset,
    name: row.name,
    scope: row.ownerId ? "personal" : "workspace",
    enabled: !!row.enabled,
    status: row.status,
    statusDetail: row.statusDetail,
    lastCheckedAt: row.lastCheckedAt,
    secretHint: row.secretEnc ? (config.secretHint ?? "••••") : null,
    authHeader: config.authHeader ?? null,
    authScheme: config.authScheme ?? "bearer",
    url: canEdit ? row.url : null,
    tool: canEdit ? (config.tool ?? null) : null,
    tools: (row.toolsJson ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      readOnly: !!t.readOnly,
      enabled: !disabled.has(t.name),
    })),
    canEdit,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

const usableBy = (ctx: Caller) =>
  and(
    eq(aiConnections.workspaceId, ctx.workspace.id),
    or(isNull(aiConnections.ownerId), eq(aiConnections.ownerId, ctx.user.id)),
  );

/** A connection this person may see: the workspace's, or their own. Anything else is a 404. */
export async function getConnectionFor(ctx: Caller, id: string): Promise<ConnectionRow> {
  const row = await db().query.aiConnections.findFirst({
    where: and(eq(aiConnections.id, id), usableBy(ctx)),
  });
  if (!row) throw notFound("Connection not found");
  return row;
}

export async function listConnections(ctx: Caller, ai: ResolvedAi): Promise<ConnectionDTO[]> {
  const rows = await db()
    .select()
    .from(aiConnections)
    .where(usableBy(ctx))
    .limit(MAX_CONNECTIONS + 20);
  return rows
    .map((r) => toConnectionDTO(r, ctx, ai))
    .sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Talking to the server

const sessions = new Map<string, string>();
export const sessionKey = (id: string, updatedAt: string) => `${id}:${updatedAt}`;
export const cachedSession = (key: string) => sessions.get(key) ?? null;
export function rememberSession(key: string, sessionId: string | null) {
  if (sessions.size > 200) sessions.clear();
  if (sessionId) sessions.set(key, sessionId);
  else sessions.delete(key);
}

export type ProbeResult =
  | { ok: true; tools: AiConnectionTool[]; serverName: string | null }
  | { ok: false; message: string };

const explain = (error: unknown): string => {
  if (error instanceof McpError) return error.message;
  if (error instanceof Error && "status" in error) return error.message;
  return "Couldn’t connect to that address";
};

/** Connects and lists the tools, without saving anything. */
export async function probeConnection(
  target: ConnectionTarget,
  signal?: AbortSignal,
): Promise<ProbeResult> {
  try {
    if (target.kind === "http") {
      if (!target.tool) return { ok: false, message: "Describe the tool first" };
      validateMcpUrl(target.url);
      const reply = await callHttpTool(target, {}, signal, { probe: true });
      if (reply.status === 401 || reply.status === 403)
        return {
          ok: false,
          message: `The endpoint refused the request (${reply.status}). Check the secret.`,
        };
      if (reply.status >= 500 || reply.status === 404)
        return { ok: false, message: `The endpoint answered ${reply.status}.` };
      const { method: _m, ...tool } = target.tool;
      return { ok: true, tools: [tool], serverName: null };
    }
    const client = new McpClient({ url: target.url, headers: authHeaders(target), signal });
    const tools = await client.listTools();
    return {
      ok: true,
      serverName: client.serverName,
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        readOnly: t.readOnly,
      })),
    };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** The target for a saved connection (opens its credential). */
export async function targetOf(row: ConnectionRow): Promise<ConnectionTarget> {
  const config = row.configJson ?? {};
  return {
    kind: row.kind,
    url: row.url,
    secret: await openSecret(row.secretEnc),
    authHeader: config.authHeader,
    authScheme: config.authScheme,
    tool: config.tool,
  };
}

// ---------------------------------------------------------------------------------------------
// Writes

const invalidate = () => localDeletePrefix("ai:conn-tools:");

async function requireConnectors(
  ctx: Caller,
  scope: "workspace" | "personal",
): Promise<ResolvedAi> {
  const ai = await requireAi(ctx, "connectors");
  if (ctx.role === "guest") throw forbidden("Guests can’t connect tools");
  if (scope === "workspace") requireBuilder(ai);
  return ai;
}

function defaultDisabled(tools: AiConnectionTool[]): string[] {
  if (tools.length <= DEFAULT_TOOL_LIMIT) return [];
  const ordered = [...tools].sort((a, b) => Number(!!b.readOnly) - Number(!!a.readOnly));
  return ordered.slice(DEFAULT_TOOL_LIMIT).map((t) => t.name);
}

export async function createConnection(
  ctx: Caller,
  input: ConnectionInput,
): Promise<ConnectionRow> {
  await requireConnectors(ctx, input.scope);
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM ai_connections WHERE workspace_id = ?",
    [ctx.workspace.id],
  );
  if ((count?.n ?? 0) >= MAX_CONNECTIONS)
    throw badRequest(`A workspace can have up to ${MAX_CONNECTIONS} connections`);
  const url = validateMcpUrl(input.url).href;
  const preset = presetById(input.preset);
  const probe = await probeConnection({
    kind: input.kind,
    url,
    secret: input.token || null,
    authHeader: input.authHeader,
    authScheme: input.authScheme,
    tool: input.tool ? { ...input.tool } : undefined,
  });
  if (!probe.ok) throw badRequest(probe.message);
  const now = nowIso();
  const config: AiConnectionConfig = {
    authHeader: input.authHeader,
    authScheme: input.authScheme,
    tool: input.kind === "http" ? input.tool : undefined,
    disabledTools: defaultDisabled(probe.tools),
    secretHint: input.token ? secretHint(input.token) : undefined,
  };
  const row: ConnectionRow = {
    id: newId(),
    workspaceId: ctx.workspace.id,
    ownerId: input.scope === "personal" ? ctx.user.id : null,
    kind: input.kind,
    preset: preset?.id ?? null,
    name: input.name,
    url,
    secretEnc: input.token ? await sealSecret(input.token) : null,
    configJson: config,
    toolsJson: input.kind === "http" ? [] : probe.tools,
    status: "ok",
    statusDetail: null,
    lastCheckedAt: now,
    enabled: 1,
    createdBy: ctx.user.id,
    createdAt: now,
    updatedAt: now,
  };
  if (input.kind === "http" && input.tool) {
    const { method: _m, ...tool } = input.tool;
    row.toolsJson = [tool];
  }
  await db().insert(aiConnections).values(row);
  invalidate();
  return row;
}

export async function getConnectionForEdit(
  ctx: Caller,
  id: string,
  ai: ResolvedAi,
): Promise<ConnectionRow> {
  const row = await getConnectionFor(ctx, id);
  if (!canEditConnection(row, ctx, ai)) throw forbidden("You can’t change this connection");
  return row;
}

export async function updateConnection(
  ctx: Caller,
  id: string,
  patch: ConnectionPatch,
): Promise<ConnectionRow> {
  const ai = await requireAi(ctx, "connectors");
  const row = await getConnectionForEdit(ctx, id, ai);
  const config: AiConnectionConfig = { ...(row.configJson ?? {}) };
  const set: Partial<ConnectionRow> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.enabled !== undefined) set.enabled = patch.enabled ? 1 : 0;
  if (patch.url !== undefined) {
    const next = validateMcpUrl(patch.url);
    if (patch.token === undefined && row.secretEnc && !sameServer(row.url, next.href))
      throw badRequest(CREDENTIAL_MOVES);
    set.url = next.href;
  }
  if (patch.authHeader !== undefined) config.authHeader = patch.authHeader;
  if (patch.authScheme !== undefined) config.authScheme = patch.authScheme;
  if (patch.tool !== undefined) {
    if (row.kind !== "http") throw badRequest("Only HTTP tools have a tool definition");
    config.tool = patch.tool;
    const { method: _m, ...tool } = patch.tool;
    set.toolsJson = [tool];
  }
  if (patch.token !== undefined) {
    set.secretEnc = patch.token ? await sealSecret(patch.token) : null;
    config.secretHint = patch.token ? secretHint(patch.token) : undefined;
  }
  if (patch.disabledTools) {
    const known = new Set((row.toolsJson ?? []).map((t) => t.name));
    config.disabledTools = patch.disabledTools.filter((n) => known.has(n));
  }
  if (patch.readOnlyTools) {
    const wanted = new Set(patch.readOnlyTools);
    set.toolsJson = (set.toolsJson ?? row.toolsJson ?? []).map((t) => ({
      ...t,
      readOnly: wanted.has(t.name),
    }));
  }
  set.configJson = config;
  // A changed address or credential invalidates the last check.
  if (patch.url !== undefined || patch.token !== undefined || patch.authHeader !== undefined) {
    set.status = "unchecked";
    set.statusDetail = null;
  }
  await db()
    .update(aiConnections)
    .set(set)
    .where(and(eq(aiConnections.id, row.id), eq(aiConnections.workspaceId, ctx.workspace.id)));
  invalidate();
  return { ...row, ...set } as ConnectionRow;
}

/** Whether two addresses are the same server (scheme, host and port), ignoring the path. */
export const sameServer = (a: string, b: string): boolean => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

/** A saved credential stays with the server it was given for: moving it needs it typed again. */
export const CREDENTIAL_MOVES =
  "Enter the credential again when you change the server’s address, so it isn’t sent somewhere it wasn’t given for.";

/** Connects again, lists the tools and records the outcome. New tools arrive switched on. */
export async function refreshConnection(
  ctx: Caller,
  id: string,
  signal?: AbortSignal,
): Promise<{ row: ConnectionRow; ok: boolean; message: string | null }> {
  const ai = await requireAi(ctx, "connectors");
  const row = await getConnectionForEdit(ctx, id, ai);
  const probe = await probeConnection(await targetOf(row), signal);
  const now = nowIso();
  const set: Partial<ConnectionRow> = {
    status: probe.ok ? "ok" : "error",
    statusDetail: probe.ok ? null : probe.message,
    lastCheckedAt: now,
    updatedAt: now,
  };
  if (probe.ok && row.kind === "mcp") {
    const previous = new Map((row.toolsJson ?? []).map((t) => [t.name, t]));
    set.toolsJson = probe.tools.map((t) => ({
      ...t,
      // A choice someone made that a tool is safe to read-only stays theirs.
      readOnly: t.readOnly || !!previous.get(t.name)?.readOnly,
    }));
    const config = { ...(row.configJson ?? {}) };
    config.disabledTools = (config.disabledTools ?? []).filter((n) =>
      probe.tools.some((t) => t.name === n),
    );
    set.configJson = config;
  }
  await db()
    .update(aiConnections)
    .set(set)
    .where(and(eq(aiConnections.id, row.id), eq(aiConnections.workspaceId, ctx.workspace.id)));
  invalidate();
  return {
    row: { ...row, ...set } as ConnectionRow,
    ok: probe.ok,
    message: probe.ok ? null : probe.message,
  };
}

export async function deleteConnection(ctx: Caller, id: string): Promise<void> {
  const ai = await requireAi(ctx, "connectors");
  const row = await getConnectionForEdit(ctx, id, ai);
  await db()
    .delete(aiConnections)
    .where(and(eq(aiConnections.id, row.id), eq(aiConnections.workspaceId, ctx.workspace.id)));
  invalidate();
}

/** Agents (visible to the caller) that use this connection, for the detail view. */
export async function agentsUsing(
  ctx: Caller,
  id: string,
): Promise<{ id: string; name: string }[]> {
  const rows = await db()
    .select({
      id: aiAgents.id,
      name: aiAgents.name,
      config: aiAgents.configJson,
      visibility: aiAgents.visibility,
      createdBy: aiAgents.createdBy,
    })
    .from(aiAgents)
    .where(and(eq(aiAgents.workspaceId, ctx.workspace.id), eq(aiAgents.archived, 0)));
  return rows
    .filter(
      (r) =>
        (r.visibility === "workspace" || r.createdBy === ctx.user.id) &&
        r.config?.connectionIds?.includes(id),
    )
    .map((r) => ({ id: r.id, name: r.name }));
}

export { authHeaders, type ConnectionTarget };
