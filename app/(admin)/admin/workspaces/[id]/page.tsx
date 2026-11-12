import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { getAdminWorkspace } from "@/server/admin/workspaces";
import { AuditTable } from "@/ui/admin/audit-table";
import {
  Badge,
  PageHeader,
  Section,
  Sparkline,
  Stat,
  formatBytes,
  formatNumber,
} from "@/ui/admin/common";
import { Table, Td, Th, Tr, smallLinkClass } from "@/ui/admin/table";
import { WorkspaceControls } from "@/ui/admin/workspace-controls";
import { ChevronLeft } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "Workspace" };

export default async function WorkspaceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await adminOrNotFound();
  const { id } = await params;
  const [detail, audit] = await Promise.all([
    getAdminWorkspace(id),
    listAudit({ workspaceId: id, limit: 10 }),
  ]);
  const { workspace: ws, usage, quotas, members } = detail;
  const latest = usage[usage.length - 1];
  return (
    <>
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="min-w-0 break-words">{ws.name}</span>
            <Badge>{ws.status}</Badge>
          </span>
        }
        description={
          <>
            <span className="font-mono text-[13px]">{ws.slug}</span>
            {ws.discordGuildName ? ` · ${ws.discordGuildName}` : ""}
            {ws.statusReason ? ` · ${ws.statusReason}` : ""}
          </>
        }
        actions={
          <Link href="/admin/workspaces" className={smallLinkClass}>
            <ChevronLeft size={14} aria-hidden />
            All workspaces
          </Link>
        }
      />

      <Section title="Usage">
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Pages"
            value={formatNumber(latest?.pages)}
            hint={`of ${formatNumber(quotas.maxPages)}`}
          />
          <Stat
            label="Storage"
            value={formatBytes(latest?.storage_bytes)}
            hint={`of ${formatBytes(quotas.storageBytes)}`}
          />
          <Stat
            label="Members"
            value={formatNumber(latest?.members)}
            hint={`of ${formatNumber(quotas.maxMembers)}`}
          />
          <Stat label="Active, 30 days" value={formatNumber(latest?.active_30d)} />
        </div>
        <div className="mb-6 grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1 text-[12px] font-medium text-[var(--text-secondary)]">
              Pages, last 30 days
            </div>
            <Sparkline values={usage.map((u) => u.pages)} label="Pages over the last 30 days" />
          </div>
          <div>
            <div className="mb-1 text-[12px] font-medium text-[var(--text-secondary)]">
              Storage, last 30 days
            </div>
            <Sparkline
              values={usage.map((u) => u.storage_bytes)}
              label="Storage over the last 30 days"
            />
          </div>
        </div>
        {usage.length ? (
          <Table className="max-h-[320px]">
            <thead>
              <tr>
                <Th>Day</Th>
                <Th className="text-right">Pages</Th>
                <Th className="text-right">Rows</Th>
                <Th className="text-right">Files</Th>
                <Th className="text-right">Storage</Th>
                <Th className="text-right">Members</Th>
                <Th className="text-right">Guests</Th>
                <Th className="text-right">Active 1d</Th>
                <Th className="text-right">Active 30d</Th>
                <Th className="text-right">Edits</Th>
              </tr>
            </thead>
            <tbody>
              {[...usage].reverse().map((u) => (
                <Tr key={u.day}>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    <time dateTime={u.day}>{u.day}</time>
                  </Td>
                  <Td className="text-right">{formatNumber(u.pages)}</Td>
                  <Td className="text-right">{formatNumber(u.database_rows)}</Td>
                  <Td className="text-right">{formatNumber(u.files)}</Td>
                  <Td className="whitespace-nowrap text-right">{formatBytes(u.storage_bytes)}</Td>
                  <Td className="text-right">{formatNumber(u.members)}</Td>
                  <Td className="text-right">{formatNumber(u.guests)}</Td>
                  <Td className="text-right">{formatNumber(u.active_1d)}</Td>
                  <Td className="text-right">{formatNumber(u.active_30d)}</Td>
                  <Td className="text-right">{formatNumber(u.edits)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Section>

      <WorkspaceControls
        key={`${ws.updatedAt}`}
        id={ws.id}
        name={ws.name}
        slug={ws.slug}
        status={ws.status}
        isDefault={!!ws.isDefault}
        purgeAfter={ws.purgeAfter}
        quotas={quotas}
        members={members}
      />

      <Section title="Recent activity">
        <AuditTable
          rows={audit.rows}
          emptyDescription="Actions an admin takes on this workspace are recorded here."
        />
      </Section>
    </>
  );
}
