import { formatMicros } from "@/ai/models";
import { adminOrNotFound } from "@/server/admin/guard";
import {
  WORKSPACES_PER_PAGE,
  WORKSPACE_SORTS,
  countAdminWorkspaces,
  listAdminWorkspaces,
} from "@/server/admin/workspaces";
import { listWorkspaceAi } from "@/server/ai/admin";
import { all } from "@/server/db/client";
import {
  Badge,
  EMPTY,
  FilterTabs,
  PageHeader,
  When,
  formatBytes,
  formatNumber,
  listHref,
  parsePage,
  parseSort,
  sortLink,
} from "@/ui/admin/common";
import { SearchForm } from "@/ui/admin/search-form";
import { AdminChrome } from "@/ui/admin/shell";
import { Pager, SortTh, Table, Td, Th, Tr, linkClass } from "@/ui/admin/table";
import { EmptyState } from "@/ui/empty-state";
import { Building2 } from "@/ui/icons";
import { WorkspaceIcon } from "@/ui/onboarding/workspace-icon";
import Link from "next/link";

export const metadata = { title: "Workspaces" };

const STATUS_TABS = [
  { value: undefined, label: "All" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "deleted", label: "Deleted" },
] as const;

export default async function WorkspacesPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    sort?: string;
    dir?: string;
    page?: string;
  }>;
}) {
  await adminOrNotFound("workspaces.read");
  const { q: rawQ, status, sort: rawSort, dir: rawDir, page: rawPage } = await searchParams;
  const q = rawQ?.trim().slice(0, 100) || undefined;
  const valid = ["active", "suspended", "deleted"].includes(status ?? "") ? status : undefined;
  const sorting = parseSort(rawSort, rawDir, WORKSPACE_SORTS);
  const matching = await countAdminWorkspaces({ q, status: valid });
  const page = Math.min(parsePage(rawPage), Math.max(1, Math.ceil(matching / WORKSPACES_PER_PAGE)));
  const [rows, counts, aiRows] = await Promise.all([
    listAdminWorkspaces({
      q,
      status: valid,
      sort: sorting.active,
      dir: sorting.dir,
      offset: (page - 1) * WORKSPACES_PER_PAGE,
    }),
    all<{ status: string; n: number }>(
      "SELECT status, COUNT(*) AS n FROM workspace GROUP BY status",
    ),
    listWorkspaceAi(),
  ]);
  const ai = new Map(aiRows.map((r) => [r.id, r]));
  const count = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const total = counts.reduce((sum, c) => sum + c.n, 0);
  const state = {
    q,
    status: valid,
    sort: sorting.active,
    dir: sorting.active ? sorting.dir : undefined,
  };
  const href = (changes: Partial<typeof state> & { page?: number }) =>
    listHref("/admin/workspaces", { ...state, ...changes });
  const column = (key: (typeof WORKSPACE_SORTS)[number], firstDir: "asc" | "desc") => {
    const link = sortLink(sorting, key, firstDir);
    return { href: href({ sort: link.sort, dir: link.dir }), direction: link.direction };
  };
  const live = rows.some((r) => r.live);
  return (
    <>
      <AdminChrome trail={[{ title: "Workspaces", href: "/admin/workspaces" }]} />
      <PageHeader
        title="Workspaces"
        description="Every workspace on this deployment, with its owner, status and usage."
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <FilterTabs
          label="Workspace status"
          tabs={STATUS_TABS.map((tab) => ({
            label: tab.label,
            count: tab.value ? (count[tab.value] ?? 0) : total,
            href: href({ status: tab.value }),
            active: tab.value === valid,
          }))}
        />
        <SearchForm
          action="/admin/workspaces"
          q={q}
          hidden={{ status: valid, sort: state.sort, dir: state.dir }}
          placeholder="Name, address or server"
          label="Search workspaces by name, address or Discord server"
        />
      </div>
      {rows.length ? (
        <>
          <Table>
            <thead>
              <tr>
                <SortTh {...column("name", "asc")}>Workspace</SortTh>
                <Th className="hidden md:table-cell">Owner</Th>
                <Th>Status</Th>
                <SortTh {...column("members", "desc")} className="text-right">
                  Members
                </SortTh>
                <Th className="hidden lg:table-cell">AI</Th>
                <SortTh {...column("pages", "desc")} className="hidden text-right sm:table-cell">
                  Pages
                </SortTh>
                <SortTh {...column("storage", "desc")} className="hidden text-right sm:table-cell">
                  Storage
                </SortTh>
                <SortTh {...column("created", "desc")} className="hidden lg:table-cell">
                  Created
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <Tr key={w.id}>
                  <Td className="max-w-[300px]">
                    <span className="flex min-w-0 items-center gap-2">
                      <WorkspaceIcon name={w.name} iconFileId={null} size={20} />
                      <span className="min-w-0">
                        <Link
                          href={`/admin/workspaces/${w.id}`}
                          className={`${linkClass} block truncate`}
                          title={w.name}
                        >
                          {w.name}
                        </Link>
                        <span className="block truncate font-mono text-[12px] text-[var(--text-tertiary)]">
                          /w/{w.slug}
                          {w.discord_guild_name ? ` · ${w.discord_guild_name}` : ""}
                        </span>
                      </span>
                    </span>
                  </Td>
                  <Td className="hidden max-w-[180px] truncate text-[var(--text-secondary)] md:table-cell">
                    {w.owner_name ?? <span className="text-[var(--text-tertiary)]">{EMPTY}</span>}
                  </Td>
                  <Td>
                    <Badge>{w.status}</Badge>
                  </Td>
                  <Td className="text-right">{formatNumber(w.members)}</Td>
                  <Td className="hidden whitespace-nowrap lg:table-cell">
                    {ai.get(w.id)?.enabled ? (
                      <Link href={`/admin/workspaces/${w.id}#ai`} className={linkClass}>
                        On · {ai.get(w.id)?.modelCount} models ·{" "}
                        {formatMicros(ai.get(w.id)?.spendMicros ?? 0)}
                      </Link>
                    ) : (
                      <span className="text-[var(--text-tertiary)]">Off</span>
                    )}
                  </Td>
                  <Td className="hidden text-right sm:table-cell">{formatNumber(w.pages)}</Td>
                  <Td className="hidden whitespace-nowrap text-right sm:table-cell">
                    {formatBytes(w.storage_bytes)}
                  </Td>
                  <Td className="hidden whitespace-nowrap text-[var(--text-secondary)] lg:table-cell">
                    <When at={w.created_at} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Pager
            page={page}
            pageSize={WORKSPACES_PER_PAGE}
            total={matching}
            href={(n) => href({ page: n > 1 ? n : undefined })}
            noun="workspace"
          />
          {live ? (
            <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
              Some numbers were counted just now because the daily usage rollup hasn’t reached those
              workspaces yet.
            </p>
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={<Building2 size={16} />}
          title={q || valid ? "No workspaces match" : "No workspaces yet"}
          description={
            q || valid
              ? "Try another search or status."
              : "Approved workspace requests show up here."
          }
          action={
            q || valid ? (
              <Link href="/admin/workspaces" className={linkClass}>
                Show all workspaces
              </Link>
            ) : undefined
          }
        />
      )}
    </>
  );
}
