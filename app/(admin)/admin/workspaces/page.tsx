import { adminOrNotFound } from "@/server/admin/guard";
import { listAdminWorkspaces } from "@/server/admin/workspaces";
import { Badge, PageHeader, When, formatBytes, formatNumber } from "@/ui/admin/common";
import { Table, Td, Th, Tr, ghostLinkClass, linkClass, outlineLinkClass } from "@/ui/admin/table";
import { EmptyState } from "@/ui/empty-state";
import { Input } from "@/ui/inputs";
import { Building2 } from "lucide-react";
import Link from "next/link";

export const metadata = { title: "Workspaces" };

export default async function WorkspacesPage({
  searchParams,
}: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await adminOrNotFound();
  const { q, status } = await searchParams;
  const valid = ["active", "suspended", "deleted"].includes(status ?? "") ? status : undefined;
  const rows = await listAdminWorkspaces({ q: q?.slice(0, 100), status: valid });
  return (
    <>
      <PageHeader title="Workspaces" />
      <form method="get" className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Search name, address or server"
          className="w-[260px]"
        />
        <select
          name="status"
          defaultValue={valid ?? ""}
          className="h-8 rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)]"
        >
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="deleted">Deleted</option>
        </select>
        <button type="submit" className={outlineLinkClass}>
          Search
        </button>
        <Link href="/admin/workspaces" className={ghostLinkClass}>
          Clear
        </Link>
      </form>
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
                  <Link href={`/admin/workspaces/${w.id}`} className={linkClass}>
                    {w.name}
                  </Link>
                </Td>
                <Td className="font-mono text-[13px]">{w.slug}</Td>
                <Td className="max-w-[200px] truncate text-[var(--text-secondary)]">
                  {w.discord_guild_name ?? "-"}
                </Td>
                <Td>
                  <Badge>{w.status}</Badge>
                </Td>
                <Td className="text-right tabular-nums">{formatNumber(w.members)}</Td>
                <Td className="text-right tabular-nums">{formatNumber(w.pages)}</Td>
                <Td className="whitespace-nowrap text-right tabular-nums">
                  {formatBytes(w.storage_bytes)}
                </Td>
                <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                  <When at={w.created_at} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState compact icon={<Building2 size={18} />} title="No workspaces match" />
      )}
    </>
  );
}
