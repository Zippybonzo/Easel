import { badRequest } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { placeholders } from "@/server/db/in-list";
import { updateWorkspace } from "@/server/db/queries/workspace";
import { bumpPermissionVersion } from "@/server/permissions";
import { requireWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";
import { policyOf } from "@/server/workspace-policy";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json({ policy: policyOf(ctx.workspace.settingsJson) });
});

export const PATCH = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z
      .object({
        publishing: z.enum(["members", "admins", "off"]).optional(),
        allowSearchIndexing: z.boolean().optional(),
        guestInvites: z.enum(["members", "admins", "off"]).optional(),
        exports: z.enum(["members", "admins"]).optional(),
        teamspaceCreation: z.enum(["members", "admins"]).optional(),
        defaultTeamspaceIds: z.array(z.string().min(1).max(64)).max(20).optional(),
        allowJoinLinks: z.boolean().optional(),
        allowPasswordSignup: z.boolean().optional(),
      })
      .strict(),
  );
  if (body.defaultTeamspaceIds) {
    const ids = [...new Set(body.defaultTeamspaceIds)];
    const found = ids.length
      ? await all<{ id: string }>(
          `SELECT id FROM teamspaces WHERE workspace_id = ? AND archived = 0 AND access <> 'private' AND id IN (${placeholders(ids)})`,
          [ctx.workspace.id, ...ids],
        )
      : [];
    if (found.length !== ids.length)
      throw badRequest("Default teamspaces must be open or closed teamspaces in this workspace");
    body.defaultTeamspaceIds = ids;
  }
  const ws = await updateWorkspace(ctx.workspace.id, { settings: body });
  if (body.publishing !== undefined) await bumpPermissionVersion();
  return json({ policy: policyOf(ws?.settingsJson) });
});
