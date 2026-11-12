import { storageStats } from "@/server/db/queries/workspace";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { StorageSettings } from "@/ui/app/settings/storage";
import { EmptyState } from "@/ui/empty-state";
import { Lock } from "@/ui/icons";

export const metadata = { title: "Storage" };

export default async function StoragePage() {
  const auth = await requireShellContext();
  if (!isWorkspaceAdmin(auth))
    return (
      <EmptyState
        compact
        icon={<Lock size={16} />}
        title="Only workspace admins can see this"
        description="Ask an admin of this workspace if you need something changed here."
      />
    );
  const stats = await storageStats(auth.workspace.id);
  return <StorageSettings stats={stats} />;
}
