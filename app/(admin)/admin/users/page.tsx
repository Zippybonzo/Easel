import { adminOrNotFound } from "@/server/admin/guard";
import { searchUsers, userFilters } from "@/server/admin/users";
import { Badge, FilterTabs, PageHeader, When } from "@/ui/admin/common";
import { SearchForm } from "@/ui/admin/search-form";
import { AdminChrome } from "@/ui/admin/shell";
import { Table, Td, Th, Tr, linkClass } from "@/ui/admin/table";
import { Avatar } from "@/ui/avatar";
import { EmptyState } from "@/ui/empty-state";
import { Users } from "@/ui/icons";
import Link from "next/link";

export const metadata = { title: "Users" };

const TABS = [
  { value: "all", label: "Everyone" },
  { value: "no_workspace", label: "No workspace" },
  { value: "banned", label: "Banned" },
] as const;

export default async function UsersPage({
  searchParams,
}: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  await adminOrNotFound();
  const { q: rawQ, filter: rawFilter } = await searchParams;
  const q = rawQ?.trim().slice(0, 100) || undefined;
  const filter = userFilters.find((f) => f === rawFilter) ?? "all";
  const users = await searchUsers(q ?? "", filter);
  const href = (f: string) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (f !== "all") search.set("filter", f);
    const query = search.toString();
    return query ? `/admin/users?${query}` : "/admin/users";
  };
  return (
    <>
      <AdminChrome trail={[{ title: "Users", href: "/admin/users" }]} />
      <PageHeader
        title="Users"
        description="Everyone who has signed in. Open someone to see their workspaces, sign them out or ban them."
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <FilterTabs
          label="Show"
          tabs={TABS.map((t) => ({
            label: t.label,
            href: href(t.value),
            active: t.value === filter,
          }))}
        />
        <SearchForm
          action="/admin/users"
          q={q}
          hidden={{ filter: filter === "all" ? undefined : filter }}
          placeholder="Name, username, email or Discord id"
          label="Search users"
        />
      </div>
      {users.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Person</Th>
              <Th className="text-right">Workspaces</Th>
              <Th>Status</Th>
              <Th className="hidden sm:table-cell">Last seen</Th>
              <Th className="hidden md:table-cell">Joined</Th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <Tr key={u.id}>
                <Td className="max-w-[320px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar
                      name={u.global_name || u.username}
                      src={u.avatar_url}
                      userId={u.id}
                      size={22}
                    />
                    <span className="min-w-0">
                      <Link
                        href={`/admin/users/${u.id}`}
                        className={`${linkClass} block truncate`}
                        title={u.global_name ?? u.username}
                      >
                        {u.global_name || u.username}
                      </Link>
                      <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                        @{u.username}
                      </span>
                    </span>
                  </span>
                </Td>
                <Td className="text-right">{u.workspace_count ?? 0}</Td>
                <Td>
                  {u.banned_at ? (
                    <Badge tone="banned">Banned</Badge>
                  ) : (
                    <Badge tone="active">Active</Badge>
                  )}
                </Td>
                <Td className="hidden whitespace-nowrap text-[var(--text-secondary)] sm:table-cell">
                  <When at={u.last_seen_at} />
                </Td>
                <Td className="hidden whitespace-nowrap text-[var(--text-secondary)] md:table-cell">
                  <When at={u.created_at} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState
          icon={<Users size={16} />}
          title={q ? `No one matches “${q}”` : filter === "all" ? "No users yet" : "No one here"}
          description={
            q
              ? "Try part of a name, a username or a full Discord id."
              : filter === "banned"
                ? "People you ban show up here."
                : filter === "no_workspace"
                  ? "Everyone who signed in belongs to a workspace."
                  : "People appear here once they sign in."
          }
        />
      )}
      {users.length === 100 ? (
        <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          Showing the first 100. Search to narrow it down.
        </p>
      ) : null}
    </>
  );
}
