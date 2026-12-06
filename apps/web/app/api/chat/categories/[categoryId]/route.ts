import { CHAT_CATEGORY_NAME_MAX } from "@/lib/chat/types";
import { json, parseBody, route } from "@/server/api/handler";
import { deleteCategory, renameCategory } from "@/server/chat/categories";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { categoryId } = await params;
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
  return json({ category: await renameCategory(ctx, categoryId, body.name) });
});

/** Deletes a category; its channels stay, uncategorised. */
export const DELETE = route(async (_request, { params }) => {
  const { categoryId } = await params;
  const ctx = await requireChat();
  await deleteCategory(ctx, categoryId);
  return json({ ok: true });
});
