import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminFailures } from "@/server/admin/jobs";
import { getOverview } from "@/server/admin/overview";
import { listRequests } from "@/server/admin/requests";
import { defaultQuotas } from "@/server/tenancy/workspaces";
import { AuditTable } from "@/ui/admin/audit-table";
import { AutoApproveCard } from "@/ui/admin/auto-approve";
import { PageHeader, Section, Stat, formatBytes, formatNumber } from "@/ui/admin/common";
import { RequestsList } from "@/ui/admin/requests";
import { AdminChrome } from "@/ui/admin/shell";
import { smallLinkClass } from "@/ui/admin/table";
import { AlertTriangle, ChevronRight } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  await adminOrNotFound();
  const [o, pending, failures] = await Promise.all([
    getOverview(),
    listRequests("pending"),
    listAdminFailures(),
  ]);
  const t = o.totals;
  const suspended = o.workspaces.suspended ?? 0;
  return (
    <>
      <AdminChrome trail={[]} />
      <PageHeader
        title="Overview"
        description="Workspaces, people and requests across this Easel deployment."
      />

      {pending.length ? (
        <Section
          title={`Waiting for review · ${pending.length}`}
          actions={
            pending.length > 3 ? (
              <Link href="/admin/requests" className={smallLinkClass}>
                All requests
                <ChevronRight size={14} aria-hidden />
              </Link>
            ) : undefined
          }
        >
          <RequestsList
            requests={pending.slice(0, 3)}
            status="pending"
            defaults={defaultQuotas()}
            filtered={false}
          />
        </Section>
      ) : null}

      {failures.length || suspended ? (
        <div className="mb-10 flex flex-col gap-2">
          {failures.length ? (
            <Link
              href="/admin/jobs"
              className="easel-hover flex items-center gap-2 rounded-[10px] bg-[var(--color-bg-orange)] px-3 py-2.5 text-[14px] hover:brightness-[0.98]"
            >
              <AlertTriangle size={15} aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1">
                {failures.length} background {failures.length === 1 ? "job" : "jobs"} failed after
                every retry
              </span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          ) : null}
          {suspended ? (
            <Link
              href="/admin/workspaces?status=suspended"
              className="easel-hover flex items-center gap-2 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2.5 text-[14px] hover:bg-[var(--bg-active)]"
            >
              <AlertTriangle size={15} aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1">
                {suspended} {suspended === 1 ? "workspace is" : "workspaces are"} suspended
              </span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          ) : null}
        </div>
      ) : null}

      <Section title="Platform">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Workspaces"
            value={formatNumber(o.workspaces.active ?? 0)}
            hint={`${formatNumber(suspended)} suspended · ${formatNumber(o.workspaces.deleted ?? 0)} deleted`}
            href="/admin/workspaces"
          />
          <Stat
            label="People"
            value={formatNumber(o.users)}
            hint={`${formatNumber(o.newUsersThisWeek)} new this week`}
            href="/admin/users"
          />
          <Stat
            label="Pending requests"
            value={formatNumber(o.pendingRequests)}
            hint={`${formatNumber(o.requestsThisWeek)} asked this week`}
            href="/admin/requests"
          />
          <Stat
            label="Banned"
            value={formatNumber(o.bannedUsers)}
            hint={`${formatNumber(o.activeUsers30d)} active in 30 days`}
            href={o.bannedUsers ? "/admin/users?filter=banned" : undefined}
          />
        </div>
      </Section>

      <Section
        title={
          o.usageSource.kind === "rollup"
            ? `Usage · as of ${o.usageSource.day}`
            : "Usage · counted just now"
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Stat label="Pages" value={formatNumber(t.pages)} />
          <Stat label="Database rows" value={formatNumber(t.database_rows)} />
          <Stat label="Storage" value={formatBytes(t.storage_bytes)} />
          <Stat label="Members" value={formatNumber(t.members)} />
          <Stat label="Active, 1 day" value={formatNumber(t.active_1d)} />
          <Stat label="Active, 30 days" value={formatNumber(t.active_30d)} />
        </div>
      </Section>

      <Section title="New workspaces">
        <AutoApproveCard initial={o.autoApprove} />
      </Section>

      <Section
        title="Recent activity"
        actions={
          <Link href="/admin/audit" className={smallLinkClass}>
            Audit log
            <ChevronRight size={14} aria-hidden />
          </Link>
        }
      >
        <AuditTable rows={o.recentAudit} />
      </Section>
    </>
  );
}
