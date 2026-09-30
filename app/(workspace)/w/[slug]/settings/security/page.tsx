import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { SecuritySettings } from "@/ui/app/settings/security";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  const auth = await requireShellContext();
  return <SecuritySettings canManage={isWorkspaceAdmin(auth)} />;
}
