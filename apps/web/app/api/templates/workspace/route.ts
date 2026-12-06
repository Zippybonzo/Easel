import { json, route } from "@/server/api/handler";
import { filterVisiblePageIds } from "@/server/permissions";
import { workspacePageTemplates } from "@/server/templates/queries";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const { user, workspace } = await requireWorkspaceContext({ minRole: "member" });
  const templates = await workspacePageTemplates(workspace.id);
  const visible = await filterVisiblePageIds(
    user,
    templates.map((t) => t.id),
  );
  return json({
    templates: templates
      .filter((t) => visible.has(t.id))
      .map((t) => ({
        id: t.id,
        title: t.title,
        icon: t.icon_json ? JSON.parse(t.icon_json) : null,
        updatedAt: t.updated_at,
      })),
  });
});
