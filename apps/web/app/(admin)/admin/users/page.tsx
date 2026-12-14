import { adminOrNotFound } from "@/server/admin/guard";
import {
  USERS_PER_PAGE,
  USER_SORTS,
  countUsers,
  searchUsers,
  userFilters,
} from "@/server/admin/users";
import {
  Badge,
  FilterTabs,
  PageHeader,
  When,
  listHref,
  parsePage,
  parseSort,
  sortLink,
} from "@/ui/admin/common";
import { SearchForm } from "@/ui/admin/search-form";
import { AdminChrome } from "@/ui/admin/shell";
import { Pager, SortTh, Table, Td, Th, Tr, linkClass } from "@/ui/admin/table";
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
}: {
  searchParams: Promise<{
    q?: string;
    filter?: string;
    sort?: string;
    dir?: string;
    page?: string;
  }>;
}) {
  await adminOrNotFound("users.read");
  const {
    q: rawQ,
    filter: rawFilter,
    sort: rawSort,
    dir: rawDir,
    page: rawPage,
  } = await searchParams;
  const q = rawQ?.trim().slice(0, 100) || undefined;
  const filter = userFilters.find((f) => f === rawFilter) ?? "all";
  const sorting = parseSort(rawSort, rawDir, USER_SORTS);
  const total = await countUsers(q ?? "", filter);
  const page = Math.min(parsePage(rawPage), Math.max(1, Math.ceil(total / USERS_PER_PAGE)));
  const users = await searchUsers(q ?? "", filter, {
    sort: sorting.active,
    dir: sorting.dir,
    offset: (page - 1) * USERS_PER_PAGE,
  });
  const state = {
    q,
    filter: filter === "all" ? undefined : filter,
    sort: sorting.active,
    dir: sorting.active ? sorting.dir : undefined,
  };
  const href = (changes: Partial<typeof state> & { page?: number }) =>
    listHref("/admin/users", { ...state, ...changes });
  const column = (key: (typeof USER_SORTS)[number], firstDir: "asc" | "desc") => {
    const link = sortLink(sorting, key, firstDir);
    return { href: href({ sort: link.sort, dir: link.dir }), direction: link.direction };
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
            href: href({ filter: t.value === "all" ? undefined : t.value }),
            active: t.value === filter,
          }))}
        />
        <SearchForm
          action="/admin/users"
          q={q}
          hidden={{ filter: state.filter, sort: state.sort, dir: state.dir }}
          placeholder="Name, email or Discord id"
          label="Search users"
        />
      </div>
      {users.length ? (
        <Table>
          <thead>
            <tr>
              <SortTh {...column("name", "asc")}>Person</SortTh>
              <SortTh {...column("workspaces", "desc")} className="text-right">
                Workspaces
              </SortTh>
              <Th>Status</Th>
              <SortTh {...column("seen", "desc")} className="hidden sm:table-cell">
                Last seen
              </SortTh>
              <SortTh {...column("joined", "desc")} className="hidden md:table-cell">
                Joined
              </SortTh>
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
      <Pager
        page={page}
        pageSize={USERS_PER_PAGE}
        total={total}
        href={(n) => href({ page: n > 1 ? n : undefined })}
        noun="person"
        plural="people"
      />
    </>
  );
}
