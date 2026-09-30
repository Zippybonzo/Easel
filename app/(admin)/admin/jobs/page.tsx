import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminFailures } from "@/server/admin/jobs";
import { PageHeader } from "@/ui/admin/common";
import { JobsTable } from "@/ui/admin/jobs";

export const metadata = { title: "Jobs" };

export default async function JobsPage() {
  await adminOrNotFound();
  return (
    <>
      <PageHeader title="Jobs" description="Background jobs that failed, across every workspace." />
      <JobsTable failures={await listAdminFailures()} />
    </>
  );
}
