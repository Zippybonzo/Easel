import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { apiTokens } from "@/server/db/schema";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { and, eq } from "drizzle-orm";

export const DELETE = route(async (_request, { params }) => {
  const { tokenId } = await params;
  const { user, workspace } = await requireWorkspaceContext();
  const removed = await db()
    .delete(apiTokens)
    .where(
      and(
        eq(apiTokens.id, tokenId),
        eq(apiTokens.userId, user.id),
        eq(apiTokens.workspaceId, workspace.id),
      ),
    )
    .returning({ id: apiTokens.id });
  if (!removed.length) throw notFound("Token not found");
  return json({ ok: true });
});
