import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { storageStats, updateWorkspace } from "@/server/db/queries/workspace";
import { canReadFile, getFile } from "@/server/files";
import {
  isWorkspaceAdmin,
  requireWorkspaceAdmin,
  requireWorkspaceContext,
} from "@/server/tenancy/context";
import { publicWorkspace } from "@/server/tenancy/dto";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const admin = isWorkspaceAdmin(ctx);
  const includeStorage = new URL(request.url).searchParams.get("storage") === "1";
  return json({
    workspace: publicWorkspace(ctx.workspace, admin),
    storage: includeStorage && admin ? await storageStats(ctx.workspace.id) : undefined,
  });
});

export const PATCH = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(120).optional(),
      iconFileId: z.string().nullable().optional(),
      settings: z
        .object({
          adminsSeePrivateTeamspaces: z.boolean().optional(),
          startWeekOn: z.union([z.literal(0), z.literal(1)]).optional(),
          allowAnonymousForms: z.boolean().optional(),
          pageAnalyticsEnabled: z.boolean().optional(),
          spellcheckEnabled: z.boolean().optional(),
          chatEnabled: z.boolean().optional(),
          chatAgents: z.boolean().optional(),
          chatAgentAdders: z.enum(["everyone", "admins"]).optional(),
          discordInviteUrl: z.string().url().max(300).optional(),
          versionRetention: z
            .object({
              fullDays: z.number().int().min(1).max(3650),
              dailyDays: z.number().int().min(1).max(3650),
              weeklyDays: z.number().int().min(1).max(3650),
            })
            .optional(),
        })
        .strict()
        .optional(),
    }),
  );
  if (body.iconFileId) {
    const file = await getFile(body.iconFileId);
    if (
      !file ||
      file.workspaceId !== ctx.workspace.id ||
      !(await canReadFile(ctx.user, file)).allowed
    )
      throw notFound("File not found");
  }
  const ws = await updateWorkspace(ctx.workspace.id, body);
  return json({ workspace: ws ? publicWorkspace(ws, true) : null });
});
