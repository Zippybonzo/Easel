import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import {
  listShares,
  removeShare,
  restrictionOf,
  setRestriction,
  setShare,
  shareScope,
} from "@/server/db/queries/shares";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { requirePermission, visibleTeamspaceIds } from "@/server/permissions";
import { commenterSuggestionsAllowed } from "@/server/suggestions/policy";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { requirePublicShareAllowed } from "@/server/workspace-policy-guards";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const level = await requirePermission(user, pageId, "view");
  const page = await first<{ workspace_id: string }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  const ctx = await requireWorkspaceContext({ workspaceId: page?.workspace_id });
  const candidatesAllowed = level === "full" && ctx.role !== "guest";
  const scope = await shareScope(pageId);
  // Only a teamspace share that does something is offered: the page's own teamspace.
  const teamspaceIds = scope.teamspaceId
    ? (await visibleTeamspaceIds(ctx)).filter((id) => id === scope.teamspaceId)
    : [];
  const [shares, members, teamspaces, restriction, commenterSuggestions] = await Promise.all([
    listShares(pageId),
    candidatesAllowed ? listMembers(ctx.workspace.id) : Promise.resolve([]),
    candidatesAllowed && teamspaceIds.length
      ? listTeamspaces(ctx.workspace.id, teamspaceIds)
      : Promise.resolve([]),
    restrictionOf(pageId),
    commenterSuggestionsAllowed(pageId),
  ]);
  return json({
    shares: shares.filter((s) => s.subjectType !== "restricted"),
    restriction: restriction
      ? {
          mode: restriction.mode,
          inherited: restriction.inherited,
          from:
            restriction.inherited && restriction.sourcePageId
              ? await first<{ id: string; title: string }>(
                  "SELECT id, title FROM pages WHERE id = ?",
                  [restriction.sourcePageId],
                )
              : null,
        }
      : null,
    commenterSuggestions,
    private: scope.private,
    teamspaceId: scope.teamspaceId,
    candidates: [
      ...members
        .filter((m) => !m.disabled)
        .map((m) => ({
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
    z.union([
      z.object({
        subjectType: z.enum(["user", "teamspace", "everyone", "public"]),
        subjectId: z.string().default(""),
        role: z.enum(["full", "edit", "comment", "view"]),
      }),
      // Only people added by name open it; everyone else gets nothing, or comment-and-suggest.
      z.object({
        subjectType: z.literal("restricted"),
        mode: z.enum(["off", "hidden", "comment"]),
      }),
    ]),
  );
  if (input.subjectType === "restricted") {
    await setRestriction(pageId, input.mode, user.id);
    return json({ ok: true });
  }
  if (input.subjectType === "public") await requirePublicShareAllowed(pageId);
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
