import { auditFilterNames, listAudit, listAuditActors } from "@/server/admin/audit";
import { adminOrNotFound } from "@/server/admin/guard";
import { all } from "@/server/db/client";
import { AuditTable, auditActionLabel } from "@/ui/admin/audit-table";
import { PageHeader, listHref } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";
import { ghostLinkClass, outlineLinkClass } from "@/ui/admin/table";
import { Button } from "@/ui/button";
import { ChevronRight, X } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import Link from "next/link";

export const metadata = { title: "Audit log" };

type Search = {
  q?: string;
  workspaceId?: string;
  targetId?: string;
  action?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
  cursor?: string;
};

const FILTERS = ["q", "workspaceId", "targetId", "action", "actorUserId", "from", "to"] as const;

const selectClass =
  "h-8 w-full rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)] sm:w-auto sm:max-w-[220px]";

export default async function AuditPage({ searchParams }: { searchParams: Promise<Search> }) {
  await adminOrNotFound("audit.read");
  const params = await searchParams;
  const value = (key: (typeof FILTERS)[number]) => params[key]?.trim().slice(0, 100) || undefined;
  const [actions, actors, { rows, nextCursor }, names] = await Promise.all([
    all<{ action: string }>("SELECT DISTINCT action FROM admin_audit_log ORDER BY action").then(
      (r) => r.map((x) => x.action),
    ),
    listAuditActors(),
    listAudit({
      q: value("q"),
      workspaceId: value("workspaceId"),
      targetId: value("targetId"),
      action: value("action"),
      actorUserId: value("actorUserId"),
      from: value("from"),
      to: value("to"),
      cursor: params.cursor || undefined,
    }),
    auditFilterNames({ workspaceId: value("workspaceId"), targetId: value("targetId") }),
  ]);
  const active = Object.fromEntries(FILTERS.map((k) => [k, value(k)])) as Record<
    (typeof FILTERS)[number],
    string | undefined
  >;
  const filtered = FILTERS.some((k) => active[k]);
  const href = (
    changes: Partial<Record<(typeof FILTERS)[number] | "cursor", string | undefined>>,
  ) => listHref("/admin/audit", { ...active, ...changes });
  const chips = [
    active.workspaceId && {
      label: `Workspace: ${names.workspace ?? active.workspaceId.slice(0, 8)}`,
      clear: href({ workspaceId: undefined }),
    },
    active.targetId && {
      label: `About: ${names.target ?? active.targetId.slice(0, 8)}`,
      clear: href({ targetId: undefined }),
    },
  ].filter((c): c is { label: string; clear: string } => !!c);
  const next = nextCursor ? href({ cursor: nextCursor }) : null;
  return (
    <>
      <AdminChrome trail={[{ title: "Audit log", href: "/admin/audit" }]} />
      <PageHeader
        title="Audit log"
        description="Every action taken in this console, and automatic ones, newest first. Entries can’t be changed or removed."
      />
      <form method="get" role="search" className="mb-3 flex flex-wrap items-center gap-2">
        {active.workspaceId ? (
          <input type="hidden" name="workspaceId" value={active.workspaceId} />
        ) : null}
        {active.targetId ? <input type="hidden" name="targetId" value={active.targetId} /> : null}
        <Input
          type="search"
          name="q"
          defaultValue={active.q}
          placeholder="Reason, workspace or person"
          aria-label="Search the audit log"
          className="w-full sm:w-[240px]"
        />
        <select
          name="action"
          defaultValue={active.action ?? ""}
          aria-label="Action"
          className={selectClass}
        >
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {auditActionLabel(a)}
            </option>
          ))}
        </select>
        <select
          name="actorUserId"
          defaultValue={active.actorUserId ?? ""}
          aria-label="Done by"
          className={selectClass}
        >
          <option value="">Anyone</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <Input
          type="date"
          name="from"
          defaultValue={active.from}
          aria-label="From date"
          className="w-full sm:w-[150px]"
        />
        <span aria-hidden className="hidden text-[13px] text-[var(--text-tertiary)] sm:inline">
          to
        </span>
        <Input
          type="date"
          name="to"
          defaultValue={active.to}
          aria-label="To date"
          className="w-full sm:w-[150px]"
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
      {chips.length ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <Link
              key={chip.label}
              href={chip.clear}
              aria-label={`Remove filter: ${chip.label}`}
              className="easel-hover inline-flex h-6 items-center gap-1 rounded-full bg-[var(--bg-hover)] pl-2.5 pr-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
            >
              {chip.label}
              <X size={12} aria-hidden />
            </Link>
          ))}
        </div>
      ) : null}
      <AuditTable
        rows={rows}
        emptyTitle={filtered ? "No entries match" : undefined}
        emptyDescription={filtered ? "Try removing a filter." : undefined}
      />
      {nextCursor || params.cursor ? (
        <nav aria-label="Audit log pages" className="mt-4 flex items-center justify-end gap-2">
          {params.cursor ? (
            <Link href={href({ cursor: undefined })} className={ghostLinkClass}>
              Newest entries
            </Link>
          ) : null}
          {next ? (
            <Link href={next} className={outlineLinkClass}>
              Older entries
              <ChevronRight size={14} aria-hidden />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
