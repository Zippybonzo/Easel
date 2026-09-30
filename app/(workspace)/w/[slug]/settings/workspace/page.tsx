import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { WorkspaceSettingsForm } from "@/ui/app/settings/workspace";

export const metadata = { title: "Workspace" };

export default async function WorkspaceSettingsPage() {
  const auth = await requireShellContext();
  const workspace = auth.workspace;
  return (
    <WorkspaceSettingsForm
      workspace={{
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        settings: workspace.settingsJson,
      }}
      canManage={isWorkspaceAdmin(auth)}
    />
  );
}
