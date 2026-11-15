import { listAudit } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { all } from "@/server/db/client";
import { AuditTable, auditActionLabel } from "@/ui/admin/audit-table";
import { PageHeader } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";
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
  const actions = (
    await all<{ action: string }>("SELECT DISTINCT action FROM admin_audit_log ORDER BY action")
  ).map((r) => r.action);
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
      <AdminChrome trail={[{ title: "Audit log", href: "/admin/audit" }]} />
      <PageHeader
        title="Audit log"
        description="Every action taken in this console, and automatic ones, newest first. Entries can’t be changed or removed."
      />
      <form method="get" role="search" className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          name="workspaceId"
          defaultValue={params.workspaceId}
          placeholder="Workspace id"
          aria-label="Workspace id"
          spellCheck={false}
          className="w-full sm:w-[200px]"
        />
        <select
          name="action"
          defaultValue={params.action ?? ""}
          aria-label="Action"
          className="h-8 w-full rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)] sm:w-[220px]"
        >
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {auditActionLabel(a)}
            </option>
          ))}
        </select>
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
