import { adminOrNotFound } from "@/server/admin/guard";
import { listRequests, requestStatuses } from "@/server/admin/requests";
import { PageHeader } from "@/ui/admin/common";
import { RequestTabs, RequestsTable } from "@/ui/admin/requests";

export const metadata = { title: "Requests" };

export default async function RequestsPage({
  searchParams,
}: { searchParams: Promise<{ status?: string }> }) {
  await adminOrNotFound();
  const { status: raw } = await searchParams;
  const status = requestStatuses.find((s) => s === raw) ?? "pending";
  const requests = await listRequests(status);
  return (
    <>
      <PageHeader title="Requests" description="Workspace requests from Discord server owners." />
      <RequestTabs status={status} />
      <RequestsTable requests={requests} status={status} />
    </>
  );
}
