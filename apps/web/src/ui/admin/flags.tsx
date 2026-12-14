"use client";

import { api } from "@/lib/fetcher";
import { KNOWN_PLAN_IDS } from "@/lib/flags";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Flag } from "@/ui/icons";
import { Checkbox, Input, Slider, Switch, Textarea } from "@/ui/inputs";
import { useState } from "react";
import { Can, useAdminCan } from "./access";
import { Badge, Section, SectionNote, When } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr } from "./table";

export type FlagRow = {
  key: string;
  description: string;
  enabled: number;
  rolloutPercent: number;
  planIds: string[];
  workspaceIds: string[];
  archivedAt: string | null;
  updatedAt: string;
};

const planLabel = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** One line saying who a flag reaches, in the order the evaluation reads it. */
export function flagReach(f: Pick<FlagRow, "planIds" | "rolloutPercent" | "workspaceIds">): string {
  const who = f.planIds.length ? f.planIds.map(planLabel).join(", ") : "All plans";
  const share = f.rolloutPercent >= 100 ? "" : ` · ${f.rolloutPercent}% of workspaces`;
  const allow = f.workspaceIds.length
    ? ` · +${f.workspaceIds.length} named workspace${f.workspaceIds.length === 1 ? "" : "s"}`
    : "";
  return `${who}${share}${allow}`;
}

function PlanPicker({
  value,
  onChange,
  extra = [],
}: { value: string[]; onChange: (next: string[]) => void; extra?: string[] }) {
  const ids = [...new Set([...KNOWN_PLAN_IDS, ...extra, ...value])];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {ids.map((id) => (
        <label key={id} className="flex items-center gap-2 text-[14px]">
          <Checkbox
            checked={value.includes(id)}
            onCheckedChange={(on) => onChange(on ? [...value, id] : value.filter((v) => v !== id))}
            aria-label={planLabel(id)}
          />
          {planLabel(id)}
        </label>
      ))}
    </div>
  );
}

type Draft = {
  key: string;
  description: string;
  rollout: number;
  planIds: string[];
  workspaces: string;
};

const blank: Draft = { key: "", description: "", rollout: 100, planIds: [], workspaces: "" };

const toDraft = (f: FlagRow): Draft => ({
  key: f.key,
  description: f.description,
  rollout: f.rolloutPercent,
  planIds: f.planIds,
  workspaces: f.workspaceIds.join("\n"),
});

const ids = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

function FlagFields({
  draft,
  onChange,
  creating,
  extraPlans,
}: { draft: Draft; onChange: (d: Draft) => void; creating: boolean; extraPlans: string[] }) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <div className="mb-3 flex flex-col gap-4">
      {creating ? (
        <div>
          <label htmlFor="flag-key" className={adminLabelClass}>
            Key
          </label>
          <Input
            id="flag-key"
            value={draft.key}
            onChange={(e) => set({ key: e.target.value.toLowerCase() })}
            placeholder="ai.new-composer"
            spellCheck={false}
            autoCapitalize="off"
            className="font-mono"
          />
        </div>
      ) : null}
      <div>
        <label htmlFor="flag-desc" className={adminLabelClass}>
          What it does
        </label>
        <Input
          id="flag-desc"
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
          placeholder="Shown to the team, never to users"
        />
      </div>
      <div>
        <span className={adminLabelClass}>Plans</span>
        <PlanPicker
          value={draft.planIds}
          onChange={(planIds) => set({ planIds })}
          extra={extraPlans}
        />
        <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
          {draft.planIds.length
            ? "Only workspaces on these plans get it. This is how a beta is limited to a plan."
            : "None picked means every plan."}
        </p>
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="flag-rollout" className={adminLabelClass}>
            Rollout
          </label>
          <span className="text-[13px] tabular-nums text-[var(--text-secondary)]">
            {draft.rollout}% of workspaces
          </span>
        </div>
        <Slider value={draft.rollout} onValueChange={(rollout) => set({ rollout })} step={5} />
      </div>
      <div>
        <label htmlFor="flag-ws" className={adminLabelClass}>
          Always on for these workspaces
        </label>
        <Textarea
          id="flag-ws"
          rows={2}
          value={draft.workspaces}
          onChange={(e) => set({ workspaces: e.target.value })}
          placeholder="Workspace ids, one per line. They skip the plan and rollout limits."
          className="font-mono text-[13px]"
        />
      </div>
    </div>
  );
}

export function FlagsScreen({ flags }: { flags: FlagRow[] }) {
  const act = useAdminAction();
  const canWrite = useAdminCan("flags.write");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<FlagRow | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [showArchived, setShowArchived] = useState(false);
  const live = flags.filter((f) => !f.archivedAt);
  const archived = flags.filter((f) => f.archivedAt);
  const extraPlans = flags.flatMap((f) => f.planIds);

  const toggle = (f: FlagRow, enabled: boolean) =>
    act(
      () => api(`/api/admin/flags/${f.key}`, { method: "PATCH", json: { enabled } }),
      enabled ? `${f.key} is on` : `${f.key} is off`,
    ).catch(() => {});

  const openCreate = () => {
    setDraft(blank);
    setCreating(true);
  };
  const openEdit = (f: FlagRow) => {
    setDraft(toDraft(f));
    setEditing(f);
  };

  const body = (d: Draft) => ({
    description: d.description,
    rolloutPercent: d.rollout,
    planIds: d.planIds,
    workspaceIds: ids(d.workspaces),
  });

  const row = (f: FlagRow) => (
    <Tr
      key={f.key}
      menu={
        canWrite
          ? [
              { type: "item", label: "Edit rules", onSelect: () => openEdit(f) },
              {
                type: "item",
                label: f.archivedAt ? "Restore" : "Archive",
                onSelect: () =>
                  void act(
                    () =>
                      api(`/api/admin/flags/${f.key}`, {
                        method: "PATCH",
                        json: { archived: !f.archivedAt },
                      }),
                    f.archivedAt ? "Flag restored" : "Flag archived",
                  ).catch(() => {}),
              },
            ]
          : undefined
      }
    >
      <Td className="max-w-[360px]">
        <div className="truncate font-mono text-[13px]">{f.key}</div>
        {f.description ? (
          <div className="truncate text-[12px] text-[var(--text-tertiary)]">{f.description}</div>
        ) : null}
      </Td>
      <Td className="whitespace-nowrap text-[var(--text-secondary)]">{flagReach(f)}</Td>
      <Td className="whitespace-nowrap text-[var(--text-secondary)]">
        <When at={f.updatedAt} />
      </Td>
      <Td className="w-[1%] whitespace-nowrap">
        <div className="flex items-center justify-end gap-3">
          {f.archivedAt ? (
            <Badge tone="archived">Archived</Badge>
          ) : (
            <>
              <Badge tone={f.enabled ? "on" : "off"}>{f.enabled ? "On" : "Off"}</Badge>
              <Switch
                checked={!!f.enabled}
                disabled={!canWrite}
                onCheckedChange={(on) => void toggle(f, on)}
                aria-label={`${f.key} enabled`}
              />
            </>
          )}
          {canWrite ? (
            <Button size="sm" variant="outline" onClick={() => openEdit(f)}>
              Edit
            </Button>
          ) : null}
        </div>
      </Td>
    </Tr>
  );

  const head = (
    <thead>
      <tr>
        <Th>Flag</Th>
        <Th>Reaches</Th>
        <Th>Changed</Th>
        <Th>
          <span className="sr-only">State</span>
        </Th>
      </tr>
    </thead>
  );

  return (
    <>
      <Section
        title="Feature flags"
        actions={
          <Can scope="flags.write">
            <Button size="sm" variant="outline" onClick={openCreate}>
              New flag
            </Button>
          </Can>
        }
      >
        <SectionNote>
          Turn features on and off without a deploy. A flag reaches a workspace when it is on, the
          workspace is on one of its plans (if it names any), and it falls inside the rollout.
          Changes reach every server within about ten seconds.
        </SectionNote>
        {live.length ? (
          <Table>
            {head}
            <tbody>{live.map(row)}</tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            icon={<Flag size={16} />}
            title="No flags yet"
            description="Create one to ship a feature dark, then open it to a plan or a share of workspaces."
          />
        )}
      </Section>

      {archived.length ? (
        <Section title="Archived">
          {showArchived ? (
            <Table>
              {head}
              <tbody>{archived.map(row)}</tbody>
            </Table>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setShowArchived(true)}>
              Show {archived.length} archived
            </Button>
          )}
        </Section>
      ) : null}

      <ConfirmDialog
        open={creating}
        onOpenChange={setCreating}
        title="New flag"
        description="It starts off. Turn it on from the list once the code that reads it has shipped."
        confirmLabel="Create flag"
        confirmDisabled={!draft.key.trim()}
        onConfirm={async () => {
          await act(
            () =>
              api("/api/admin/flags", {
                method: "POST",
                json: { key: draft.key.trim(), ...body(draft) },
              }),
            "Flag created",
          );
        }}
      >
        <FlagFields draft={draft} onChange={setDraft} creating extraPlans={extraPlans} />
      </ConfirmDialog>

      <ConfirmDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing ? `Edit ${editing.key}` : "Edit flag"}
        confirmLabel="Save rules"
        reasonLabel="Reason"
        reasonPlaceholder="Optional, for example why the rollout is changing"
        minReason={0}
        onConfirm={async (reason) => {
          if (!editing) return;
          await act(
            () =>
              api(`/api/admin/flags/${editing.key}`, {
                method: "PATCH",
                json: { ...body(draft), reason: reason || undefined },
              }),
            "Flag updated",
          );
        }}
      >
        <FlagFields draft={draft} onChange={setDraft} creating={false} extraPlans={extraPlans} />
      </ConfirmDialog>
    </>
  );
}
