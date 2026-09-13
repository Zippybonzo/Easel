import { formatBytes } from "@/lib/upload";
import { storageStats } from "@/server/db/queries/workspace";
import { StorageSettings } from "@/ui/app/settings/storage";

export const metadata = { title: "Storage" };

export default async function StoragePage() {
  const stats = await storageStats();
  return <StorageSettings stats={stats} />;
}
