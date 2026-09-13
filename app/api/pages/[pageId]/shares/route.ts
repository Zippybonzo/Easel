import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { listShares, removeShare, setShare } from "@/server/db/queries/shares";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { requirePermission, visibleTeamspaceIds } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const [shares, members, teamspaces] = await Promise.all([
    listShares(pageId),
    listMembers(),
    listTeamspaces(await visibleTeamspaceIds(user)),
  ]);
  return json({
    shares,
    candidates: [
      ...members
        .filter((m: any) => !m.disabled)
        .map((m: any) => ({
          id: m.id,
          name: m.global_name || m.username,
          avatarUrl: m.avatar_url,
          kind: "user" as const,
        })),
      ...teamspaces.map((t) => ({
        id: t.id,
        name: t.name,
        avatarUrl: null,
        kind: "teamspace" as const,
      })),
    ],
  });
});

export const PUT = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const input = await parseBody(
    request,
    z.object({
      subjectType: z.enum(["user", "teamspace", "everyone", "public"]),
      subjectId: z.string().default(""),
      role: z.enum(["full", "edit", "comment", "view"]),
    }),
  );
  await setShare(pageId, input.subjectType, input.subjectId ?? "", input.role, user.id);
  return json({ ok: true });
});

export const DELETE = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const url = new URL(request.url);
  await removeShare(
    pageId,
    url.searchParams.get("subjectType") ?? "user",
    url.searchParams.get("subjectId") ?? "",
  );
  return json({ ok: true });
});
