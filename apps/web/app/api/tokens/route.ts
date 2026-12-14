import { forbidden } from "@/lib/errors";
import { sha256Hex } from "@/lib/hash";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { json, parseBody, route } from "@/server/api/handler";
import { db, raw } from "@/server/db/client";
import { apiTokens } from "@/server/db/schema";
import { requireFeature } from "@/server/plans";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { getQuotas } from "@/server/tenancy/workspaces";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

export const GET = route(async () => {
  const { user, workspace } = await requireWorkspaceContext();
  const tokens = await db()
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      last_used_at: apiTokens.lastUsedAt,
      created_at: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, user.id),
        eq(apiTokens.workspaceId, workspace.id),
        isNull(apiTokens.revokedAt),
      ),
    )
    .orderBy(desc(apiTokens.createdAt));
  return json({ tokens });
});

export const POST = route(async (request) => {
  const { user, workspace } = await requireWorkspaceContext({ minRole: "member" });
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.enum(["read", "write"])).default(["read"]),
    }),
  );
  await requireFeature(workspace, "api_access");
  const { apiTokensPerUser } = await getQuotas(workspace.id);
  const token = `easel_${shortToken(24)}`;
  const now = nowIso();
  const inserted = await raw()
    .prepare(
      `INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, workspace_id, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM api_tokens WHERE user_id = ? AND workspace_id = ? AND revoked_at IS NULL) < ?`,
    )
    .bind(
      newId(),
      user.id,
      body.name,
      await sha256Hex(token),
      JSON.stringify(body.scopes ?? ["read"]),
      workspace.id,
      now,
      now,
      user.id,
      workspace.id,
      apiTokensPerUser,
    )
    .run();
  if (!inserted.meta.changes)
    throw forbidden(
      `You can have up to ${apiTokensPerUser} API tokens in ${workspace.name}. Delete one you no longer use to create another.`,
    );
  return json({ token }, { status: 201 });
});
