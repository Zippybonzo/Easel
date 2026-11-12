import { adminOrNotFound } from "@/server/admin/guard";
import { getAdminUser } from "@/server/admin/users";
import { Badge, PageHeader, Section, When, userLabel } from "@/ui/admin/common";
import { Table, Td, Th, Tr, linkClass, smallLinkClass } from "@/ui/admin/table";
import { UserControls } from "@/ui/admin/user-controls";
import { EmptyState } from "@/ui/empty-state";
import { Building2, ChevronLeft } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "User" };

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await adminOrNotFound();
  const { id } = await params;
  const { user, memberships, sessionCount, credential } = await getAdminUser(id);
  return (
    <>
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="min-w-0 break-words">{userLabel(user)}</span>
            {user.banned_at ? <Badge tone="banned">Banned</Badge> : null}
          </span>
        }
        description={
          <>
            Discord id <span className="font-mono text-[13px]">{user.discord_id}</span> ·{" "}
            <span className="tabular-nums">{sessionCount}</span>{" "}
            {sessionCount === 1 ? "session" : "sessions"} · last seen{" "}
            <When at={user.last_seen_at} />
          </>
        }
        actions={
          <Link href="/admin/users" className={smallLinkClass}>
            <ChevronLeft size={14} aria-hidden />
            All users
          </Link>
        }
      />
      {user.banned_at ? (
        <p
          role="status"
          className="mb-8 rounded-[8px] bg-[var(--color-bg-red)] px-3 py-2 text-[14px] [text-wrap:pretty]"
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
          />
        )}
      </Section>
    </>
  );
}
