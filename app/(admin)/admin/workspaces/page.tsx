import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminWorkspaces } from "@/server/admin/workspaces";
import {
  Badge,
  EMPTY,
  FilterTabs,
  PageHeader,
  When,
  formatBytes,
  formatNumber,
} from "@/ui/admin/common";
import { Table, Td, Th, Tr, ghostLinkClass, linkClass } from "@/ui/admin/table";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Building2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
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
}: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await adminOrNotFound();
  const { q, status } = await searchParams;
  const valid = ["active", "suspended", "deleted"].includes(status ?? "") ? status : undefined;
  const rows = await listAdminWorkspaces({ q: q?.slice(0, 100), status: valid });
  const href = (params: { q?: string; status?: string }) => {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.status) search.set("status", params.status);
    const query = search.toString();
    return query ? `/admin/workspaces?${query}` : "/admin/workspaces";
  };
  return (
    <>
      <PageHeader title="Workspaces" description="Every workspace, with its status and usage." />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <FilterTabs
          label="Workspace status"
          tabs={STATUS_TABS.map((tab) => ({
            label: tab.label,
            href: href({ q, status: tab.value }),
            active: tab.value === valid,
          }))}
        />
        <form method="get" role="search" className="flex flex-wrap items-center gap-2">
          {valid ? <input type="hidden" name="status" value={valid} /> : null}
          <Input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Name, address or server"
            aria-label="Search workspaces by name, address or Discord server"
            className="w-full sm:w-[240px]"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
          {q ? (
            <Link href={href({ status: valid })} className={ghostLinkClass}>
              Clear
            </Link>
          ) : null}
        </form>
      </div>
      {rows.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Address</Th>
              <Th>Discord server</Th>
              <Th>Status</Th>
              <Th className="text-right">Members</Th>
              <Th className="text-right">Pages</Th>
              <Th className="text-right">Storage</Th>
              <Th>Created</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <Tr key={w.id}>
                <Td className="max-w-[220px] truncate">
                  <Link href={`/admin/workspaces/${w.id}`} className={linkClass} title={w.name}>
                    {w.name}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap font-mono text-[13px]">{w.slug}</Td>
                <Td className="max-w-[200px] truncate text-[var(--text-secondary)]">
                  {w.discord_guild_name ?? (
                    <span className="text-[var(--text-tertiary)]">{EMPTY}</span>
                  )}
                </Td>
                <Td>
                  <Badge>{w.status}</Badge>
                </Td>
                <Td className="text-right">{formatNumber(w.members)}</Td>
                <Td className="text-right">{formatNumber(w.pages)}</Td>
                <Td className="whitespace-nowrap text-right">{formatBytes(w.storage_bytes)}</Td>
                <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                  <When at={w.created_at} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState
          compact
          icon={<Building2 size={16} />}
          title={q || valid ? "No workspaces match" : "No workspaces yet"}
          description={
            q || valid
              ? "Try another search or status."
              : "Approved workspace requests show up here."
          }
        />
      )}
    </>
  );
}
