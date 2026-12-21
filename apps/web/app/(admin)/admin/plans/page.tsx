import { adminOrNotFound } from "@/server/admin/guard";
import { all } from "@/server/db/client";
import { listPlans } from "@/server/plans";
import { listUpgradeRequests, pendingUpgradeCount } from "@/server/plans/requests";
import { FilterTabs, PageHeader, Section, SectionNote } from "@/ui/admin/common";
import { PlanEditor, UpgradeRequests } from "@/ui/admin/plans";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Plans" };

const STATUSES = ["pending", "approved", "declined", "withdrawn"] as const;

export default async function PlansPage({
  searchParams,
}: { searchParams: Promise<{ tab?: string; status?: string }> }) {
  await adminOrNotFound("plans.read");
  const { tab, status: rawStatus } = await searchParams;
  const requests = tab === "requests";
  const status = STATUSES.find((s) => s === rawStatus) ?? "pending";
  const [plans, pending] = await Promise.all([listPlans(), pendingUpgradeCount()]);
  const tabs = [
    { label: "Plans", href: "/admin/plans", active: !requests },
    {
      label: "Upgrade requests",
      href: "/admin/plans?tab=requests",
      active: requests,
      count: pending,
    },
  ];
  const counts = new Map(
    (
      await all<{ plan_id: string; n: number }>(
        "SELECT plan_id, COUNT(*) AS n FROM workspace WHERE status <> 'deleted' GROUP BY plan_id",
      )
    ).map((r) => [r.plan_id, r.n]),
  );
  const planNames = Object.fromEntries(plans.map((p) => [p.id, p.name]));
  return (
    <>
      <AdminChrome trail={[{ title: "Plans", href: "/admin/plans" }]} />
      <PageHeader
        title="Plans"
        description="Each workspace is on a plan that sets its limits and which features it can use. There's no checkout yet: workspaces ask to upgrade and you decide."
      />
      <div className="mb-5">
        <FilterTabs label="Plans sections" tabs={tabs} />
      </div>
      {requests ? (
        <Section title="Upgrade requests">
          <div className="mb-3">
            <FilterTabs
              label="Request status"
              tabs={STATUSES.map((s) => ({
                label: s[0].toUpperCase() + s.slice(1),
                href: `/admin/plans?tab=requests&status=${s}`,
                active: s === status,
              }))}
            />
          </div>
          <UpgradeRequests
            rows={await listUpgradeRequests(status)}
            status={status}
            planNames={planNames}
          />
        </Section>
      ) : (
        <Section title="Limits and features">
          <SectionNote>
            Changing a plan's limits changes every workspace on it, except those with custom limits.
          </SectionNote>
          <div className="space-y-3">
            {plans.map((p) => (
              <PlanEditor key={p.id} plan={p} workspaces={counts.get(p.id) ?? 0} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
