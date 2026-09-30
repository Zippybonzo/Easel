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
import { Table, Td, Th, Tr } from "@/ui/admin/table";
import { WorkspaceControls } from "@/ui/admin/workspace-controls";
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
          <span className="flex items-center gap-2">
            {ws.name} <Badge>{ws.status}</Badge>
          </span>
        }
        description={
          <>
            <span className="font-mono">{ws.slug}</span>
            {ws.discordGuildName ? ` - ${ws.discordGuildName}` : ""}
            {ws.statusReason ? ` - ${ws.statusReason}` : ""}
          </>
        }
        actions={
          <Link
            href="/admin/workspaces"
            className="text-[13px] text-[var(--text-secondary)] hover:underline"
          >
            All workspaces
          </Link>
        }
      />

      <Section title="Usage">
        <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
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
        <div className="mb-3 grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1 text-[12px] text-[var(--text-secondary)]">Pages, last 30 days</div>
            <Sparkline values={usage.map((u) => u.pages)} label="Pages over the last 30 days" />
          </div>
          <div>
            <div className="mb-1 text-[12px] text-[var(--text-secondary)]">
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
                  <Td className="whitespace-nowrap">{u.day}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.pages)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.database_rows)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.files)}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">
                    {formatBytes(u.storage_bytes)}
                  </Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.members)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.guests)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.active_1d)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.active_30d)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(u.edits)}</Td>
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
        <AuditTable rows={audit.rows} />
      </Section>
    </>
  );
}
