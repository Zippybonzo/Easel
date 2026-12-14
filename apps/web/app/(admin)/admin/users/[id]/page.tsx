import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { getAdminUser } from "@/server/admin/users";
import { AuditTable } from "@/ui/admin/audit-table";
import { Badge, PageHeader, Section, When, userLabel } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";
import { Table, Td, Th, Tr, linkClass, smallLinkClass } from "@/ui/admin/table";
import { MailAddressPermission, UserControls } from "@/ui/admin/user-controls";
import { EmptyState } from "@/ui/empty-state";
import { Building2, ChevronRight } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "User" };

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await adminOrNotFound("users.read");
  const { id } = await params;
  const {
    user,
    memberships,
    sessionCount,
    credential,
    requests,
    manageMailAddresses,
    mailAddresses,
  } = await getAdminUser(id);
  const audit = await listAudit({ targetId: id, limit: 10 });
  return (
    <>
      <AdminChrome
        trail={[
          { title: "Users", href: "/admin/users" },
          { title: user.global_name || user.username, href: `/admin/users/${user.id}` },
        ]}
      />
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="min-w-0 break-words">{userLabel(user)}</span>
            {user.banned_at ? <Badge tone="banned">Banned</Badge> : null}
          </span>
        }
        description={
          <>
            {user.discord_id.startsWith("local:") ? (
              "Password account, no Discord"
            ) : (
              <>
                Discord id <span className="font-mono text-[13px]">{user.discord_id}</span>
              </>
            )}{" "}
            · <span className="tabular-nums">{sessionCount}</span>{" "}
            {sessionCount === 1 ? "session" : "sessions"} · last seen{" "}
            <When at={user.last_seen_at} />
          </>
        }
      />
      {user.banned_at ? (
        <p
          role="status"
          className="mb-8 rounded-[8px] bg-[var(--color-bg-red)] px-3 py-2.5 text-[14px] leading-[20px] [text-wrap:pretty]"
        >
          <span className="font-medium">Banned</span> <When at={user.banned_at} />
          {user.banned_reason ? (
            <span className="text-[var(--text-secondary)]"> · {user.banned_reason}</span>
          ) : null}
        </p>
      ) : null}
      <Section title="Actions">
        <UserControls
          id={user.id}
          banned={!!user.banned_at}
          sessionCount={sessionCount}
          isSelf={admin.user.id === user.id}
          hasPassword={!!credential}
        />
        <p className="mt-3 text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {credential ? (
            <>
              Password sign-in as <span className="font-medium">{credential.login}</span>
              {credential.last_login_at ? (
                <>
                  {" "}
                  · last used <When at={credential.last_login_at} />
                </>
              ) : null}
            </>
          ) : (
            "No password sign-in."
          )}
        </p>
      </Section>
      <Section title="Mail">
        <MailAddressPermission id={user.id} allowed={manageMailAddresses} />
        <p className="mt-3 text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {mailAddresses.length ? (
            <>
              {mailAddresses.map((a, i) => (
                <span key={a.id}>
                  {i ? ", " : ""}
                  <Link
                    href={`/admin/mail?status=all&q=${encodeURIComponent(a.address)}`}
                    className={linkClass}
                  >
                    {a.address}
                  </Link>
                  {a.status === "pending" ? " (waiting for approval)" : ""}
                </span>
              ))}
            </>
          ) : (
            "No addresses on your mail domain."
          )}
        </p>
      </Section>
      <Section title="Workspaces">
        {memberships.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Workspace</Th>
                <Th>Role</Th>
                <Th>Membership</Th>
                <Th>Workspace status</Th>
              </tr>
            </thead>
            <tbody>
              {memberships.map((m) => (
                <Tr key={m.workspace_id}>
                  <Td className="max-w-[280px] truncate">
                    <Link
                      href={`/admin/workspaces/${m.workspace_id}`}
                      className={linkClass}
                      title={m.name}
                    >
                      {m.name}
                    </Link>
                  </Td>
                  <Td className="capitalize">{m.role}</Td>
                  <Td>
                    <Badge>{m.status}</Badge>
                  </Td>
                  <Td>
                    <Badge>{m.workspace_status}</Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            icon={<Building2 size={16} />}
            title="Not a member of any workspace"
            description={
              requests.some((r) => r.status === "pending")
                ? "They have a workspace request waiting for review."
                : "They can join one with an invite link, or request their own."
            }
          />
        )}
      </Section>
      {requests.length ? (
        <Section title="Workspace requests">
          <Table>
            <thead>
              <tr>
                <Th>Requested</Th>
                <Th>Status</Th>
                <Th>Sent</Th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <Tr key={r.id}>
                  <Td className="max-w-[320px] truncate">
                    {r.workspace_id ? (
                      <Link href={`/admin/workspaces/${r.workspace_id}`} className={linkClass}>
                        {r.requested_name}
                      </Link>
                    ) : r.status === "pending" ? (
                      <Link
                        href={`/admin/requests?status=pending#request-${r.id}`}
                        className={linkClass}
                      >
                        {r.requested_name}
                      </Link>
                    ) : (
                      r.requested_name
                    )}
                    <span className="ml-1.5 font-mono text-[12px] text-[var(--text-tertiary)]">
                      /w/{r.requested_slug}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={r.status}>{r.status === "rejected" ? "Declined" : r.status}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    <When at={r.created_at} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Section>
      ) : null}
      <Section
        title="Recent activity"
        actions={
          <Link href={`/admin/audit?targetId=${user.id}`} className={smallLinkClass}>
            Audit log
            <ChevronRight size={14} aria-hidden />
          </Link>
        }
      >
        <AuditTable
          rows={audit.rows}
          emptyDescription="Admin actions taken on this person are recorded here."
        />
      </Section>
    </>
  );
}
