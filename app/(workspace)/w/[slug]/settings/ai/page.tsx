import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { AiSettings } from "@/ui/app/settings/ai";

export const metadata = { title: "AI" };

export default async function AiSettingsPage() {
  const auth = await requireShellContext();
  return <AiSettings canManage={isWorkspaceAdmin(auth)} />;
}
