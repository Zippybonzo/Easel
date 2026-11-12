import { forbidden } from "@/lib/errors";
import { TEAMSPACE_COLORS } from "@/lib/teamspace-settings";
import { json, parseBody, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  createTeamspace,
  listArchivedTeamspaces,
  listTeamspaces,
  teamspaceMemberList,
} from "@/server/db/queries/teamspaces";
import { requireIconFile } from "@/server/files";
import { visibleTeamspaceIds } from "@/server/permissions";
import { canManageTeamspace, isWorkspaceAdmin } from "@/server/permissions/teamspace-rules";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { policyOf, requireCanCreateTeamspace } from "@/server/workspace-policy";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const archived = new URL(request.url).searchParams.get("archived") === "1";
  if (archived && !isWorkspaceAdmin(ctx.role)) throw forbidden();
  const teamspaces = archived
    ? await listArchivedTeamspaces(ctx.workspace.id)
    : await listTeamspaces(ctx.workspace.id, await visibleTeamspaceIds(ctx));
  const creation = policyOf(ctx.workspace.settingsJson).teamspaceCreation;
  return json({
    canCreate: ctx.role !== "guest" && (creation === "members" || isWorkspaceAdmin(ctx.role)),
    teamspaces: await Promise.all(
      teamspaces.map(async (t) => {
        const members = await teamspaceMemberList(t.id);
        const myRole = members.find((m: { user_id: string }) => m.user_id === ctx.user.id)?.role;
        return {
          ...t,
          members,
          memberCount: members.length,
          myRole: myRole ?? null,
          canManage: canManageTeamspace({
            workspaceRole: ctx.role,
            membershipRole: myRole ?? null,
          }),
        };
      }),
    ),
  });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  requireCanCreateTeamspace(ctx.workspace.settingsJson, ctx.role);
  const body = await parseBody(
    request,
    z.object({
      name: z.string().trim().min(1).max(120),
      icon: z.string().optional(),
      description: z.string().max(2000).optional(),
      access: z.enum(["open", "closed", "private"]).optional(),
      defaultRole: z.enum(["editor", "commenter", "viewer"]).optional(),
      color: z.enum(TEAMSPACE_COLORS).nullable().optional(),
    }),
  );
  await requireIconFile(body.icon, ctx.user, ctx.workspace.id);
  const { color, ...rest } = body;
  const teamspace = await createTeamspace({
    ...rest,
    settings: color ? { color } : undefined,
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
  });
  await invalidateSidebar();
  return json({ teamspace }, { status: 201 });
});
