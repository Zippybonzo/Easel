import { listFailures } from "@/server/queue/failures";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { JobsSettings } from "@/ui/app/settings/jobs";
import { EmptyState } from "@/ui/empty-state";
import { Lock } from "@/ui/icons";

export const metadata = { title: "Background jobs" };

export default async function JobsPage() {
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
  return <JobsSettings failures={await listFailures(auth.workspace.id)} />;
}
