import { sha256Hex } from "@/lib/hash";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { apiTokens } from "@/server/db/schema";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  const tokens = await db()
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      last_used_at: apiTokens.lastUsedAt,
      created_at: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .orderBy(desc(apiTokens.createdAt));
  return json({ tokens });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.enum(["read", "write"])).default(["read"]),
    }),
  );
  const token = `easel_${shortToken(24)}`;
  const now = nowIso();
  await db()
    .insert(apiTokens)
    .values({
      id: newId(),
      userId: user.id,
      name: body.name,
      tokenHash: await sha256Hex(token),
      scopes: (body.scopes ?? ["read"]) as string[],
      createdAt: now,
      updatedAt: now,
    });
  return json({ token }, { status: 201 });
});
