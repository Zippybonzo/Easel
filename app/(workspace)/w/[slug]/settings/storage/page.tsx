import { formatBytes } from "@/lib/upload";
import { storageStats } from "@/server/db/queries/workspace";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { StorageSettings } from "@/ui/app/settings/storage";

export const metadata = { title: "Storage" };

export default async function StoragePage() {
  const auth = await requireShellContext();
  if (!isWorkspaceAdmin(auth))
    return <p className="text-[14px] text-[var(--text-secondary)]">Admins only.</p>;
  const stats = await storageStats(auth.workspace.id);
  return <StorageSettings stats={stats} />;
}
