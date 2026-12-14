"use client";

import { api } from "@/lib/fetcher";
import { FEATURES, type PlanDto, formatPrice } from "@/server/plans/catalog";
import type { AdminUpgradeRow } from "@/server/plans/requests";
import { Button } from "@/ui/button";
import { Checkbox, Input, Select, Switch } from "@/ui/inputs";
import { useState } from "react";
import { Badge, When, userLabel } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { QuotaFields, parseQuotaValues, quotaValues } from "./quota-fields";
import { Table, Td, Th, Tr, linkClass } from "./table";

/** One plan's price, limits and features, editable in place. */
export function PlanEditor({ plan, workspaces }: { plan: PlanDto; workspaces: number }) {
  const act = useAdminAction();
  const [name, setName] = useState(plan.name);
  const [tagline, setTagline] = useState(plan.tagline);
  const [price, setPrice] = useState(plan.priceCents == null ? "" : String(plan.priceCents / 100));
  const [isPublic, setPublic] = useState(plan.isPublic);
  const [features, setFeatures] = useState<string[]>(plan.features);
  const [values, setValues] = useState(() => quotaValues(plan.quotas));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError(null);
    const parsed = parseQuotaValues(values);
    if ("error" in parsed) return setError(parsed.error);
    const dollars = price.trim() === "" ? null : Number(price);
    if (dollars !== null && (!Number.isFinite(dollars) || dollars < 0))
      return setError("Price must be a number, or empty for custom pricing.");
    setSaving(true);
    try {
      await act(
        () =>
          api(`/api/admin/plans/${plan.id}`, {
            method: "PUT",
            json: {
              name,
              tagline,
              priceCents: dollars === null ? null : Math.round(dollars * 100),
              isPublic,
              quotas: parsed.quotas,
              features,
            },
          }),
        `${name} saved`,
      );
    } catch {
      // useAdminAction has already shown the error.
    } finally {
      setSaving(false);
    }
  };

  return (
    <details
      className="group rounded-[10px] border border-[var(--border)]"
      open={plan.id === "free"}
    >
      <summary className="easel-hover flex cursor-pointer list-none items-center gap-3 rounded-[10px] px-3.5 py-3 hover:bg-[var(--bg-hover)]">
        <span className="text-[15px] font-semibold">{plan.name}</span>
        <span className="text-[13px] text-[var(--text-secondary)]">
          {formatPrice(plan.priceCents)}
          {plan.priceCents ? " / member / mo" : ""}
        </span>
        {!plan.isPublic ? <Badge tone="gray">Hidden</Badge> : null}
        <span className="ml-auto text-[13px] tabular-nums text-[var(--text-tertiary)]">
          {workspaces.toLocaleString("en-US")} workspace{workspaces === 1 ? "" : "s"}
        </span>
      </summary>
      <div className="space-y-5 border-t border-[var(--border)] px-3.5 py-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${plan.id}-name`} className={adminLabelClass}>
              Name
            </label>
            <Input id={`${plan.id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`${plan.id}-tag`} className={adminLabelClass}>
              Tagline
            </label>
            <Input
              id={`${plan.id}-tag`}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`${plan.id}-price`} className={adminLabelClass}>
              Price{" "}
              <span className="font-normal text-[var(--text-tertiary)]">
                USD per member per month
              </span>
            </label>
            <Input
              id={`${plan.id}-price`}
              type="number"
              min={0}
              step="any"
              value={price}
              placeholder="Custom"
              onChange={(e) => setPrice(e.target.value)}
              className="tabular-nums"
            />
          </div>
        </div>
        <div>
          <div className={adminLabelClass}>Limits</div>
          <QuotaFields idPrefix={`plan-${plan.id}`} values={values} onChange={setValues} />
        </div>
        <fieldset>
          <legend className={adminLabelClass}>Includes</legend>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <label key={f.key} className="flex items-start gap-2 text-[13px]">
                <Checkbox
                  checked={features.includes(f.key)}
                  onCheckedChange={(on) =>
                    setFeatures((cur) => (on ? [...cur, f.key] : cur.filter((k) => k !== f.key)))
                  }
                  aria-label={f.label}
                  className="mt-0.5"
                />
                <span>
                  {f.label}
                  <span className="block text-[12px] text-[var(--text-tertiary)]">
                    {f.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[13px]">
            <Switch
              checked={isPublic}
              onCheckedChange={setPublic}
              disabled={plan.id === "free"}
              aria-label="Shown to workspaces"
            />
            Shown to workspaces
          </label>
          <Button variant="primary" className="ml-auto" onClick={save} loading={saving}>
            Save plan
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--danger-text)]">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}

/** The queue of workspaces asking to move plan. Approving moves them and applies the plan's limits. */
export function UpgradeRequests({
  rows,
  status,
  planNames,
}: { rows: AdminUpgradeRow[]; status: string; planNames: Record<string, string> }) {
  const act = useAdminAction();
  const [dialog, setDialog] = useState<{
    row: AdminUpgradeRow;
    decision: "approve" | "decline";
  } | null>(null);
  if (!rows.length)
    return (
      <p className="px-0.5 py-6 text-[14px] text-[var(--text-secondary)]">
        {status === "pending" ? "No one is waiting on an upgrade." : "Nothing here yet."}
      </p>
    );
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Workspace</Th>
            <Th>Move</Th>
            <Th>Asked by</Th>
            <Th>Note</Th>
            <Th className="text-right">When</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Tr key={r.id}>
              <Td>
                <a href={`/admin/workspaces/${r.workspace_id}`} className={linkClass}>
                  {r.workspace_name}
                </a>
                <span className="ml-2 text-[12px] text-[var(--text-tertiary)]">
                  {r.members} member{r.members === 1 ? "" : "s"}
                </span>
              </Td>
              <Td className="whitespace-nowrap">
                {planNames[r.from_plan_id] ?? r.from_plan_id} →{" "}
                <strong>{planNames[r.to_plan_id] ?? r.to_plan_id}</strong>
              </Td>
              <Td>
                {r.username ? userLabel({ username: r.username, global_name: r.global_name }) : "—"}
              </Td>
              <Td className="max-w-[260px] truncate text-[var(--text-secondary)]">
                {r.message ?? r.trigger ?? "—"}
              </Td>
              <Td className="whitespace-nowrap text-right">
                <When at={r.created_at} />
              </Td>
              <Td className="whitespace-nowrap text-right">
                {r.status === "pending" ? (
                  <span className="inline-flex gap-1">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => setDialog({ row: r, decision: "approve" })}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDialog({ row: r, decision: "decline" })}
                    >
                      Decline
                    </Button>
                  </span>
                ) : (
                  <Badge tone={r.status === "declined" ? "rejected" : r.status}>{r.status}</Badge>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {dialog ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={
            dialog.decision === "approve"
              ? `Move ${dialog.row.workspace_name} to ${planNames[dialog.row.to_plan_id] ?? dialog.row.to_plan_id}?`
              : "Decline this request?"
          }
          description={
            dialog.decision === "approve"
              ? "Their limits switch to the new plan's, replacing any custom limits."
              : "They'll see your reason on their plan page."
          }
          confirmLabel={dialog.decision === "approve" ? "Approve" : "Decline"}
          reasonLabel={dialog.decision === "approve" ? "Note (optional)" : "Reason"}
          minReason={dialog.decision === "approve" ? 0 : 3}
          onConfirm={async (note) => {
            await act(
              () =>
                api(`/api/admin/upgrade-requests/${dialog.row.id}`, {
                  method: "POST",
                  json: { decision: dialog.decision, note: note || undefined },
                }),
              dialog.decision === "approve" ? "Plan changed" : "Request declined",
            );
          }}
        />
      ) : null}
    </>
  );
}

/** Moves one workspace to a plan from its detail page. */
export function WorkspacePlanControls({
  workspaceId,
  planId,
  custom,
  plans,
}: { workspaceId: string; planId: string; custom: boolean; plans: PlanDto[] }) {
  const act = useAdminAction();
  const [next, setNext] = useState(planId);
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(false);
  const changed = next !== planId;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={next}
        onValueChange={setNext}
        aria-label="Plan"
        className="w-[200px]"
        options={plans.map((p) => ({ value: p.id, label: p.name }))}
      />
      <Button variant="outline" disabled={!changed} onClick={() => setOpen(true)}>
        Change plan
      </Button>
      {!changed && custom ? (
        <>
          <Button variant="subtle" onClick={() => setOpen(true)}>
            Apply the plan's limits
          </Button>
          <span className="text-[12px] text-[var(--text-tertiary)]">
            Limits are custom for this workspace.
          </span>
        </>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={
          changed
            ? `Move to ${plans.find((p) => p.id === next)?.name}?`
            : "Apply the plan's limits?"
        }
        description={
          keep
            ? "Features follow the new plan. The workspace keeps the limits it has."
            : "Features and limits both follow the plan. Any custom limits are replaced."
        }
        confirmLabel="Apply"
        reasonLabel="Reason"
        onConfirm={async (reason) => {
          await act(
            () =>
              api(`/api/admin/workspaces/${workspaceId}/plan`, {
                method: "PUT",
                json: { planId: next, reason, keepCustomLimits: keep || undefined },
              }),
            "Plan updated",
          );
        }}
      >
        {changed && custom ? (
          <label className="mb-3 flex items-center gap-2 text-[13px]">
            <Checkbox checked={keep} onCheckedChange={setKeep} aria-label="Keep custom limits" />
            Keep this workspace's custom limits
          </label>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
