import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { apiTokens } from "@/server/db/schema";
import { and, eq } from "drizzle-orm";

export const DELETE = route(async (_request, { params }) => {
  const { tokenId } = await params;
  const { user } = await requireAuthContext();
  await db()
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, user.id)));
  return json({ ok: true });
});
