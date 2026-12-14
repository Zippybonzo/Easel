import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminFailures } from "@/server/admin/jobs";
import { PageHeader } from "@/ui/admin/common";
import { JobsTable } from "@/ui/admin/jobs";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Jobs" };

export default async function JobsPage() {
  await adminOrNotFound("jobs.read");
  return (
    <>
      <AdminChrome trail={[{ title: "Jobs", href: "/admin/jobs" }]} />
      <PageHeader title="Jobs" description="Background jobs that failed, across every workspace." />
      <JobsTable failures={await listAdminFailures()} />
    </>
  );
}
