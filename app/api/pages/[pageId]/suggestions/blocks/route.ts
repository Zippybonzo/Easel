import { badRequest, conflict, forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { announce, pageInfo, rightsOn } from "@/server/suggestions/service";
import { saveBlockDrafts } from "@/server/suggestions/store";
import { z } from "zod";

const zDraft = z.object({
  key: z.string().min(1).max(64),
  op: z.enum(["replace", "insert", "delete"]),
  targetId: z.string().max(64).nullable(),
  anchorId: z.string().max(64).nullable(),
  placement: z.enum(["after", "before", "child"]).nullable(),
  before: z.any(),
  after: z.any(),
});

/**
 * The block suggestions from someone's suggesting session on this page, all of them: whatever
 * isn't in the list any more (typed back to how it was) is withdrawn.
 */
export const PUT = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const page = await pageInfo(pageId);
  if (page.kind !== "page") throw badRequest("Only pages take block suggestions");
  if (page.archived) throw conflict("This page is in the trash");
  const rights = await rightsOn(user, pageId);
  if (!rights.suggest) throw forbidden("You can’t suggest changes on this page");
  const { drafts } = await parseBody(request, z.object({ drafts: z.array(zDraft).max(500) }));
  if (JSON.stringify(drafts).length > 512_000)
    throw badRequest("That’s too much to suggest at once");
  await saveBlockDrafts(page.workspace_id, pageId, user.id, drafts as any);
  await announce(pageId);
  return json({ ok: true });
});
