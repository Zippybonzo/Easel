import { adminOrNotFound } from "@/server/admin/guard";
import { listRequests, requestCounts, requestStatuses } from "@/server/admin/requests";
import { defaultQuotas } from "@/server/tenancy/workspaces";
import { PageHeader } from "@/ui/admin/common";
import { RequestTabs, RequestsList } from "@/ui/admin/requests";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Requests" };

export default async function RequestsPage({
  searchParams,
}: { searchParams: Promise<{ status?: string; q?: string }> }) {
  await adminOrNotFound("requests.read");
  const { status: raw, q: rawQ } = await searchParams;
  const status = requestStatuses.find((s) => s === raw) ?? "pending";
  const q = rawQ?.trim().slice(0, 100) || undefined;
  const [requests, counts] = await Promise.all([listRequests(status, q), requestCounts()]);
  return (
    <>
      <AdminChrome trail={[{ title: "Requests", href: "/admin/requests" }]} />
      <PageHeader
        title="Workspace requests"
        description="Approving creates the workspace with the default limits and notifies the requester. Declining needs a reason they’ll see."
      />
      <RequestTabs status={status} counts={counts} q={q} />
      <RequestsList
        key={`${status}:${q ?? ""}`}
        requests={requests}
        status={status}
        defaults={defaultQuotas()}
        filtered={!!q}
      />
    </>
  );
}
