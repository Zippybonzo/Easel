import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { loadView, viewHostOf } from "@/server/db/queries/database";
import { requireViewCreator, requireViewEditor } from "@/server/db/queries/view-access";
import { duplicateView } from "@/server/db/queries/views";
import { z } from "zod";

const body = z
  .object({ ownerBlockId: z.string().min(1).max(64), ownerPageId: z.string().min(1) })
  .partial();

export const POST = route(async (request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const text = await request.text();
  let raw: unknown = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw badRequest("Expected a JSON body");
  }
  const target = body.parse(raw);
  if (target.ownerBlockId && target.ownerPageId) {
    const existing = await loadView(viewId);
    await requireViewCreator(user, viewHostOf(existing), target);
    const owner = { ownerBlockId: target.ownerBlockId, ownerPageId: target.ownerPageId };
    return json({ view: await duplicateView(viewId, user.id, owner) }, { status: 201 });
  }
  await requireViewEditor(user, viewId);
  return json({ view: await duplicateView(viewId, user.id) }, { status: 201 });
});
