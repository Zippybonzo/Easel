import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { resolveAccessRequest } from "@/server/db/queries/shares";
import { z } from "zod";

/**
 * Approve (`granted`, with a role), decline (`denied`), or undo either (`pending`). Only
 * people with `full` on the page; anyone else gets the page's usual 404 or 403.
 */
export const PATCH = route(async (request, { params }) => {
  const { requestId } = await params;
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      status: z.enum(["granted", "denied", "pending"]),
      role: z.enum(["full", "edit", "comment", "view"]).default("edit"),
      /** With `pending` (Undo): the answer being undone. */
      undoing: z.enum(["granted", "denied"]).optional(),
    }),
  );
  return json(
    await resolveAccessRequest(requestId, body.status, body.role ?? "edit", user.id, body.undoing),
  );
});
