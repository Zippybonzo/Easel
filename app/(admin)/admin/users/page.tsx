import { adminOrNotFound } from "@/server/admin/guard";
import { searchUsers } from "@/server/admin/users";
import { Badge, PageHeader, When, userLabel } from "@/ui/admin/common";
import { Table, Td, Th, Tr, ghostLinkClass, linkClass } from "@/ui/admin/table";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Users } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import Link from "next/link";

export const metadata = { title: "Users" };

export default async function UsersPage({
  searchParams,
}: { searchParams: Promise<{ q?: string }> }) {
  await adminOrNotFound();
  const { q } = await searchParams;
  const users = await searchUsers(q?.slice(0, 100) ?? "");
  return (
    <>
      <PageHeader title="Users" description="Search by username or Discord id." />
      <form method="get" role="search" className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Username or Discord id"
          aria-label="Search users by username or Discord id"
          className="w-full sm:w-[280px]"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
        {q ? (
          <Link href="/admin/users" className={ghostLinkClass}>
            Clear
          </Link>
        ) : null}
      </form>
      {users.length ? (
        <Table>
          <thead>
            <tr>
              <Th>User</Th>
              <Th>Discord id</Th>
              <Th>Status</Th>
              <Th>Last seen</Th>
              <Th>Joined</Th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <Tr key={u.id}>
                <Td className="max-w-[260px] truncate">
                  <Link href={`/admin/users/${u.id}`} className={linkClass} title={userLabel(u)}>
                    {userLabel(u)}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap font-mono text-[13px] text-[var(--text-secondary)]">
                  {u.discord_id}
                </Td>
                <Td>
                  {u.banned_at ? (
                    <Badge tone="banned">Banned</Badge>
                  ) : (
                    <Badge tone="active">Active</Badge>
                  )}
                </Td>
                <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                  <When at={u.last_seen_at} />
                </Td>
                <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                  <When at={u.created_at} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState
          compact
          icon={<Users size={16} />}
          title={q ? `No users match “${q}”` : "No users yet"}
          description={
            q ? "Try a username or a full Discord id." : "People appear here once they sign in."
          }
        />
      )}
    </>
  );
}
