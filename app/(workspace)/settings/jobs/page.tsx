import { listFailures } from "@/server/queue/failures";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { JobsSettings } from "@/ui/app/settings/jobs";

export const metadata = { title: "Background jobs" };

export default async function JobsPage() {
  const auth = await requireShellContext();
  if (!isWorkspaceAdmin(auth))
    return <p className="text-[14px] text-[var(--text-secondary)]">Admins only.</p>;
  return <JobsSettings failures={await listFailures(auth.workspace.id)} />;
}
