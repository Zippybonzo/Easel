import { adminOrNotFound } from "@/server/admin/guard";
import { experimentResults, getExperiment } from "@/server/flags/experiments";
import { PageHeader } from "@/ui/admin/common";
import { ExperimentDetail } from "@/ui/admin/experiment-detail";
import { AdminChrome } from "@/ui/admin/shell";
import { notFound } from "next/navigation";

export const metadata = { title: "Experiment" };

export default async function ExperimentPage({ params }: { params: Promise<{ id: string }> }) {
  await adminOrNotFound("experiments.read");
  const { id } = await params;
  const experiment = await getExperiment(id).catch(() => null);
  if (!experiment) notFound();
  const results = await experimentResults(experiment);
  return (
    <>
      <AdminChrome
        trail={[
          { title: "Experiments", href: "/admin/experiments" },
          { title: experiment.name, href: `/admin/experiments/${id}` },
        ]}
      />
      <PageHeader title={experiment.name} description={experiment.description || undefined} />
      <ExperimentDetail experiment={experiment} results={results} />
    </>
  );
}
