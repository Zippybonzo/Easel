import { adminOrNotFound } from "@/server/admin/guard";
import { searchUsers } from "@/server/admin/users";
import { Badge, PageHeader, When, userLabel } from "@/ui/admin/common";
import { Table, Td, Th, Tr, ghostLinkClass, linkClass, outlineLinkClass } from "@/ui/admin/table";
import { EmptyState } from "@/ui/empty-state";
import { Input } from "@/ui/inputs";
import { Users } from "lucide-react";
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
      <form method="get" className="mb-3 flex items-center gap-2">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Username or Discord id"
          className="w-[280px]"
        />
        <button type="submit" className={outlineLinkClass}>
          Search
        </button>
        <Link href="/admin/users" className={ghostLinkClass}>
          Clear
        </Link>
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
                  <Link href={`/admin/users/${u.id}`} className={linkClass}>
                    {userLabel(u)}
                  </Link>
                </Td>
                <Td className="font-mono text-[13px] text-[var(--text-secondary)]">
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
        <EmptyState compact icon={<Users size={18} />} title="No users match" />
      )}
    </>
  );
}
