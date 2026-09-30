import { adminOrNotFound } from "@/server/admin/guard";
import { getOverview } from "@/server/admin/overview";
import { AuditTable } from "@/ui/admin/audit-table";
import { PageHeader, Section, Stat, formatBytes, formatNumber } from "@/ui/admin/common";
import Link from "next/link";

export const metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  await adminOrNotFound();
  const o = await getOverview();
  const t = o.totals;
  return (
    <>
      <PageHeader
        title="Overview"
        description={
          o.usageDay ? `Usage totals as of ${o.usageDay}` : "No usage has been recorded yet"
        }
      />
      <Section title="Platform">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat label="Active workspaces" value={formatNumber(o.workspaces.active ?? 0)} />
          <Stat label="Suspended" value={formatNumber(o.workspaces.suspended ?? 0)} />
          <Stat label="Deleted" value={formatNumber(o.workspaces.deleted ?? 0)} />
          <Stat
            label="Pending requests"
            value={
              <Link href="/admin/requests" className="hover:underline">
                {formatNumber(o.pendingRequests)}
              </Link>
            }
          />
          <Stat label="Users" value={formatNumber(o.users)} />
          <Stat label="Banned users" value={formatNumber(o.bannedUsers)} />
        </div>
      </Section>
      <Section title="Usage">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat label="Pages" value={formatNumber(t?.pages)} />
          <Stat label="Database rows" value={formatNumber(t?.database_rows)} />
          <Stat label="Storage" value={formatBytes(t?.storage_bytes)} />
          <Stat label="Members" value={formatNumber(t?.members)} />
          <Stat label="Active, 1 day" value={formatNumber(t?.active_1d)} />
          <Stat label="Active, 30 days" value={formatNumber(t?.active_30d)} />
        </div>
      </Section>
      <Section
        title="Recent activity"
        actions={
          <Link
            href="/admin/audit"
            className="text-[13px] text-[var(--text-secondary)] hover:underline"
          >
            View all
          </Link>
        }
      >
        <AuditTable rows={o.recentAudit} />
      </Section>
    </>
  );
}
