import { adminOrNotFound } from "@/server/admin/guard";
import { listExperiments } from "@/server/flags/experiments";
import { PageHeader } from "@/ui/admin/common";
import { ExperimentsScreen } from "@/ui/admin/experiments";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Experiments" };

export default async function ExperimentsPage() {
  await adminOrNotFound("experiments.read");
  const experiments = await listExperiments();
  return (
    <>
      <AdminChrome trail={[{ title: "Experiments", href: "/admin/experiments" }]} />
      <PageHeader
        title="A/B experiments"
        description="Try a new feature on part of your workspaces and let the numbers decide."
      />
      <ExperimentsScreen experiments={experiments} />
    </>
  );
}
