import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { getAdminWorkspace } from "@/server/admin/workspaces";
import { adminWorkspaceAi } from "@/server/ai/admin";
import { listPlans } from "@/server/plans";
import { WorkspaceAiControls } from "@/ui/admin/ai/workspace-ai-controls";
import { AuditTable } from "@/ui/admin/audit-table";
import {
  Badge,
  PageHeader,
  Section,
  SectionNote,
  Sparkline,
  Stat,
  When,
  formatBytes,
  formatNumber,
  userLabel,
} from "@/ui/admin/common";
import { WorkspacePlanControls } from "@/ui/admin/plans";
import { AdminChrome } from "@/ui/admin/shell";
import { Table, Td, Th, Tr, linkClass, outlineLinkClass, smallLinkClass } from "@/ui/admin/table";
import { WorkspaceControls } from "@/ui/admin/workspace-controls";
import { ArrowUpRight, ChevronRight } from "@/ui/icons";
import { WorkspaceIcon } from "@/ui/onboarding/workspace-icon";
import Link from "next/link";

export const metadata = { title: "Workspace" };

export default async function WorkspaceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await adminOrNotFound("workspaces.read");
  const { id } = await params;
  const [detail, audit, ai, planList] = await Promise.all([
    getAdminWorkspace(id),
    listAudit({ workspaceId: id, limit: 10 }),
    adminWorkspaceAi(id),
    listPlans(),
  ]);
  const { workspace: ws, usage, quotas, members, live } = detail;
  const latest = usage[usage.length - 1];
  const now = {
    pages: latest?.pages ?? live?.pages,
    storage: latest?.storage_bytes ?? live?.storage_bytes,
    members: latest?.members ?? live?.members,
    active30: latest?.active_30d ?? live?.active_30d,
  };
  const owners = members.filter((m) => m.role === "owner");
  return (
    <>
      <AdminChrome
        trail={[
          { title: "Workspaces", href: "/admin/workspaces" },
          { title: ws.name, href: `/admin/workspaces/${ws.id}` },
        ]}
      />
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <WorkspaceIcon
              name={ws.name}
              iconFileId={ws.iconFileId}
              guildIcon={ws.discordGuildIcon}
              size={32}
            />
            <span className="min-w-0 break-words">{ws.name}</span>
            <Badge>{ws.status}</Badge>
          </span>
        }
        description={
          <>
            <span className="font-mono text-[13px]">/w/{ws.slug}</span>
            {ws.discordGuildName ? ` · Discord: ${ws.discordGuildName}` : " · Invite links"}
            {owners.length ? ` · Owner: ${owners.map((o) => userLabel(o)).join(", ")}` : ""}
            {" · Created "}
            <When at={ws.createdAt} />
          </>
        }
        actions={
          ws.status === "active" ? (
            <a href={`/w/${ws.slug}`} className={outlineLinkClass}>
              Open
              <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : undefined
        }
      />

      {ws.status !== "active" ? (
        <p
          role="status"
          className={`mb-8 rounded-[8px] px-3 py-2.5 text-[14px] leading-[20px] [text-wrap:pretty] ${ws.status === "deleted" ? "bg-[var(--color-bg-red)]" : "bg-[var(--color-bg-orange)]"}`}
        >
          <span className="font-medium">{ws.status === "suspended" ? "Suspended" : "Deleted"}</span>{" "}
          <When at={ws.statusChangedAt} />
          {ws.statusReason ? ` · ${ws.statusReason}` : ""}.{" "}
          {ws.status === "suspended"
            ? "Members see a notice instead of their pages until you restore it."
            : "Members have lost access. Restore it below before its data is removed for good."}
        </p>
      ) : null}

      <Section title={latest ? `Usage · as of ${latest.day}` : "Usage · counted just now"}>
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Pages"
            value={formatNumber(now.pages)}
            hint={`of ${formatNumber(quotas.maxPages)}`}
          />
          <Stat
            label="Storage"
            value={formatBytes(now.storage)}
            hint={`of ${formatBytes(quotas.storageBytes)}`}
          />
          <Stat
            label="Members"
            value={formatNumber(now.members)}
            hint={`of ${formatNumber(quotas.maxMembers)}`}
          />
          <Stat label="Active, 30 days" value={formatNumber(now.active30)} />
        </div>
        {usage.length > 1 ? (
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
        ) : null}
        {usage.length ? (
          <details className="group">
            <summary className="easel-hover inline-flex h-7 cursor-pointer select-none items-center rounded-[6px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
              Daily numbers
            </summary>
            <Table className="mt-2 max-h-[320px]">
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
          </details>
        ) : null}
      </Section>

      <Section title={`People · ${members.length}${members.length === 200 ? "+" : ""}`}>
        {members.length ? (
          <Table className="max-h-[360px]">
            <thead>
              <tr>
                <Th>Person</Th>
                <Th>Role</Th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <Tr key={m.user_id}>
                  <Td className="max-w-[320px] truncate">
                    <Link href={`/admin/users/${m.user_id}`} className={linkClass}>
                      {userLabel(m)}
                    </Link>
                  </Td>
                  <Td className="capitalize text-[var(--text-secondary)]">{m.role}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="text-[13px] text-[var(--text-secondary)]">No active members.</p>
        )}
      </Section>

      <Section title="Plan">
        <SectionNote>
          Limits and features follow the plan. Editing the limits below makes them custom to this
          workspace.
        </SectionNote>
        <WorkspacePlanControls
          key={`${ws.planId}:${detail.quotasCustom}`}
          workspaceId={ws.id}
          planId={ws.planId}
          custom={detail.quotasCustom}
          plans={planList}
        />
      </Section>

      <WorkspaceAiControls workspaceId={ws.id} initial={ai} />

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

      <Section
        title="Recent activity"
        actions={
          <Link href={`/admin/audit?workspaceId=${ws.id}`} className={smallLinkClass}>
            Audit log
            <ChevronRight size={14} aria-hidden />
          </Link>
        }
      >
        <AuditTable
          rows={audit.rows}
          emptyDescription="Actions an admin takes on this workspace are recorded here."
        />
      </Section>
    </>
  );
}
