import { getAuth } from "@/server/auth/current-user";
import { getWorkspace } from "@/server/db/queries/workspace";
import { WorkspaceSettingsForm } from "@/ui/app/settings/workspace";

export const metadata = { title: "Workspace" };

export default async function WorkspaceSettingsPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const workspace = await getWorkspace();
  return (
    <WorkspaceSettingsForm
      workspace={{
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        settings: workspace.settingsJson,
      }}
      canManage={["owner", "admin"].includes(auth.user.role)}
    />
  );
}
