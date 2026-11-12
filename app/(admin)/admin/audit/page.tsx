import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { AuditTable } from "@/ui/admin/audit-table";
import { PageHeader } from "@/ui/admin/common";
import { ghostLinkClass, outlineLinkClass } from "@/ui/admin/table";
import { Button } from "@/ui/button";
import { ChevronRight } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import Link from "next/link";

export const metadata = { title: "Audit log" };

type Search = { workspaceId?: string; action?: string; actorUserId?: string; cursor?: string };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Search> }) {
  await adminOrNotFound();
  const params = await searchParams;
  const { rows, nextCursor } = await listAudit({
    workspaceId: params.workspaceId || undefined,
    action: params.action || undefined,
    actorUserId: params.actorUserId || undefined,
    cursor: params.cursor || undefined,
  });
  const filters = new URLSearchParams();
  for (const key of ["workspaceId", "action", "actorUserId"] as const)
    if (params[key]) filters.set(key, params[key] as string);
  const first = filters.toString();
  const filtered = first !== "";
  const next = new URLSearchParams(filters);
  if (nextCursor) next.set("cursor", nextCursor);
  return (
    <>
      <PageHeader title="Audit log" description="Every administrative action, newest first." />
      <form method="get" role="search" className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          name="workspaceId"
          defaultValue={params.workspaceId}
          placeholder="Workspace id"
          aria-label="Workspace id"
          spellCheck={false}
          className="w-full sm:w-[200px]"
        />
        <Input
          name="action"
          defaultValue={params.action}
          placeholder="Action"
          aria-label="Action"
          spellCheck={false}
          className="w-full sm:w-[180px]"
        />
        <Input
          name="actorUserId"
          defaultValue={params.actorUserId}
          placeholder="Actor user id"
          aria-label="Actor user id"
          spellCheck={false}
          className="w-full sm:w-[200px]"
        />
        <Button type="submit" variant="outline">
          Filter
        </Button>
        {filtered || params.cursor ? (
          <Link href="/admin/audit" className={ghostLinkClass}>
            Clear
          </Link>
        ) : null}
      </form>
      <AuditTable
        rows={rows}
        emptyTitle={filtered ? "No entries match" : undefined}
        emptyDescription={filtered ? "Try removing a filter." : undefined}
      />
      {nextCursor || params.cursor ? (
        <nav aria-label="Audit log pages" className="mt-4 flex items-center justify-end gap-2">
          {params.cursor ? (
            <Link
              href={first ? `/admin/audit?${first}` : "/admin/audit"}
              className={ghostLinkClass}
            >
              Newest entries
            </Link>
          ) : null}
          {nextCursor ? (
            <Link href={`/admin/audit?${next.toString()}`} className={outlineLinkClass}>
              Older entries
              <ChevronRight size={14} aria-hidden />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
