import { relativeTime } from "@/lib/time";
import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminFailures } from "@/server/admin/jobs";
import { getOverview, workspacesNearLimits, workspacesPurgingSoon } from "@/server/admin/overview";
import { listRequests } from "@/server/admin/requests";
import { first } from "@/server/db/client";
import { defaultQuotas } from "@/server/tenancy/workspaces";
import { AuditTable } from "@/ui/admin/audit-table";
import { AutoApproveCard } from "@/ui/admin/auto-approve";
import { PageHeader, Section, Stat, formatBytes, formatNumber } from "@/ui/admin/common";
import { RequestsList } from "@/ui/admin/requests";
import { SearchForm } from "@/ui/admin/search-form";
import { AdminChrome } from "@/ui/admin/shell";
import { smallLinkClass } from "@/ui/admin/table";
import { AlertTriangle, ChevronRight } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  await adminOrNotFound("overview.read");
  const [o, pending, failures, nearLimits, purging, mailPending] = await Promise.all([
    getOverview(),
    listRequests("pending"),
    listAdminFailures(),
    workspacesNearLimits(),
    workspacesPurgingSoon(),
    first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM mail_accounts WHERE kind = 'worker' AND status = 'pending'",
    )
      .then((r) => r?.n ?? 0)
      .catch(() => 0),
  ]);
  const t = o.totals;
  const suspended = o.workspaces.suspended ?? 0;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const attention: { key: string; href: string; text: string; urgent?: boolean }[] = [];
  if (failures.length)
    attention.push({
      key: "jobs",
      href: "/admin/jobs",
      text: `${plural(failures.length, "background job", "background jobs")} failed after every retry`,
      urgent: true,
    });
  if (mailPending)
    attention.push({
      key: "mail",
      href: "/admin/mail",
      text: `${plural(mailPending, "mail address is", "mail addresses are")} waiting for approval`,
    });
  if (suspended)
    attention.push({
      key: "suspended",
      href: "/admin/workspaces?status=suspended",
      text: `${plural(suspended, "workspace is", "workspaces are")} suspended`,
    });
  for (const w of purging)
    attention.push({
      key: `purge-${w.id}`,
      href: `/admin/workspaces/${w.id}`,
      text: `${w.name}’s data is erased ${relativeTime(w.purge_after)}. Restore it before then to keep it.`,
      urgent: true,
    });
  for (const n of nearLimits.slice(0, 5))
    attention.push({
      key: `limit-${n.id}-${n.what}`,
      href: `/admin/workspaces/${n.id}`,
      text: `${n.name} has used ${n.percent}% of its ${n.what} limit`,
    });
  if (nearLimits.length > 5)
    attention.push({
      key: "limits-more",
      href: "/admin/workspaces?sort=storage&dir=desc",
      text: `${nearLimits.length - 5} more near a limit`,
    });
  return (
    <>
      <AdminChrome trail={[]} />
      <PageHeader
        title="Overview"
        description="Workspaces, people and requests on this deployment."
        actions={
          <SearchForm
            action="/admin/search"
            placeholder="Find a workspace or person"
            label="Search the console"
          />
        }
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

      {attention.length ? (
        <div className="mb-10 flex flex-col gap-2">
          {attention.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              className={`easel-hover flex items-center gap-2 rounded-[8px] px-3 py-2.5 text-[14px] ${
                item.urgent
                  ? "bg-[var(--color-bg-orange)] hover:brightness-[0.98]"
                  : "bg-[var(--bg-hover)] hover:bg-[var(--bg-active)]"
              }`}
            >
              <AlertTriangle size={15} aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1">{item.text}</span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          ))}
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
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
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
