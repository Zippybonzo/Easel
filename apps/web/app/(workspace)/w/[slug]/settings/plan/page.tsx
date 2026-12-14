import { planOverview } from "@/server/plans/requests";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { PlanSettings } from "@/ui/app/settings/plan";
import { EmptyState } from "@/ui/empty-state";
import { Lock } from "@/ui/icons";

export const metadata = { title: "Plan" };

export default async function PlanPage() {
  const auth = await requireShellContext();
  if (!isWorkspaceAdmin(auth))
    return (
      <EmptyState
        compact
        icon={<Lock size={16} />}
        title="Only workspace admins can see this"
        description="Ask an admin of this workspace about the plan."
      />
    );
  return <PlanSettings overview={await planOverview(auth.workspace)} />;
}
