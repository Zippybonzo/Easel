import { CHAT_CATEGORY_NAME_MAX } from "@/lib/chat/types";
import { json, parseBody, route } from "@/server/api/handler";
import { createCategory, listCategories, reorderCategories } from "@/server/chat/categories";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

/** The workspace's channel categories, in order. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json(
    { categories: await listCategories(ctx.workspaceId) },
    { headers: { "cache-control": "no-store" } },
  );
});

/** A new category, last in the order (admins). */
export const POST = route(async (request) => {
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({
      name: z
        .string()
        .min(1)
        .max(CHAT_CATEGORY_NAME_MAX * 2),
    }),
  );
  return json({ category: await createCategory(ctx, body.name) }, { status: 201 });
});

/** Puts the categories in a new order (admins). */
export const PATCH = route(async (request) => {
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({ order: z.array(z.string().min(1).max(40)).max(200) }),
  );
  return json({ categories: await reorderCategories(ctx, body.order) });
});
