import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { AuditTable } from "@/ui/admin/audit-table";
import { PageHeader } from "@/ui/admin/common";
import { ghostLinkClass, outlineLinkClass } from "@/ui/admin/table";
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
  const next = new URLSearchParams();
  for (const key of ["workspaceId", "action", "actorUserId"] as const)
    if (params[key]) next.set(key, params[key] as string);
  if (nextCursor) next.set("cursor", nextCursor);
  return (
    <>
      <PageHeader title="Audit log" description="Every administrative action, newest first." />
      <form method="get" className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          name="workspaceId"
          defaultValue={params.workspaceId}
          placeholder="Workspace id"
          className="w-[200px]"
        />
        <Input
          name="action"
          defaultValue={params.action}
          placeholder="Action"
          className="w-[180px]"
        />
        <Input
          name="actorUserId"
          defaultValue={params.actorUserId}
          placeholder="Actor user id"
          className="w-[200px]"
        />
        <button type="submit" className={outlineLinkClass}>
          Filter
        </button>
        <Link href="/admin/audit" className={ghostLinkClass}>
          Clear
        </Link>
      </form>
      <AuditTable rows={rows} />
      {nextCursor ? (
        <div className="mt-3">
          <Link href={`/admin/audit?${next.toString()}`} className={outlineLinkClass}>
            Older entries
          </Link>
        </div>
      ) : null}
    </>
  );
}
