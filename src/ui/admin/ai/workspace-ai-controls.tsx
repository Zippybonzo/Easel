"use client";

import { formatContext } from "@/ai/models";
import type { AiCaps, AiModelRef } from "@/ai/types";
import { ApiError, api } from "@/lib/fetcher";
import { ProviderGlyph } from "@/ui/ai";
import { UsageReport } from "@/ui/app/settings/ai/usage-report";
import { Button } from "@/ui/button";
import { Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useCallback, useMemo, useState } from "react";
import { Section, SectionNote } from "../common";
import { BudgetField } from "./budget-field";
import { ModelSelectionDialog } from "./selection-dialog";
import { SpendMeter } from "./spend-meter";
import type { AdminWorkspaceAi } from "./types";

const CAPS: { key: keyof AiCaps; label: string; hint: string }[] = [
  { key: "images", label: "Image generation", hint: "Creating and editing images." },
  {
    key: "webSearch",
    label: "Web search",
    hint: "Looking things up on the web, which costs extra.",
  },
  {
    key: "customAgents",
    label: "Custom agents",
    hint: "Agents the workspace builds and schedules.",
  },
  { key: "connectors", label: "Connected tools", hint: "MCP servers and HTTP tools." },
  { key: "api", label: "API access", hint: "Running agents from code and the MCP server." },
];

function Row({
  label,
  hint,
  children,
  htmlFor,
  flush,
}: {
  flush?: boolean;
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3.5 ${flush ? "" : "border-b border-[var(--border)] last:border-b-0"}`}
    >
      <div className="min-w-0 flex-1 basis-[260px]">
        <label htmlFor={htmlFor} className="text-[14px] font-medium">
          {label}
        </label>
        {hint ? (
          <div className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {hint}
          </div>
        ) : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * A platform admin's controls for one workspace's AI: on or off, models, budget, caps and the
 * last 30 days of use. Each control saves as it changes, through the audited grant route.
 */
export function WorkspaceAiControls({
  workspaceId,
  initial,
}: { workspaceId: string; initial: AdminWorkspaceAi }) {
  const { toast } = useToast();
  const [data, setData] = useState(initial);
  const [picker, setPicker] = useState(false);
  const { grant } = data;

  const save = useCallback(
    async (body: Record<string, unknown>, optimistic: Partial<typeof grant>, done?: string) => {
      const before = data;
      setData((d) => ({ ...d, grant: { ...d.grant, ...optimistic } }));
      try {
        setData(
          await api<AdminWorkspaceAi>(`/api/admin/workspaces/${workspaceId}/ai`, {
            method: "PUT",
            json: body,
          }),
        );
        toast(done ?? "Saved");
      } catch (e) {
        setData(before);
        toast(e instanceof ApiError ? e.message : "Could not save. Try again.", { tone: "error" });
        throw e;
      }
    },
    [data, workspaceId, toast],
  );

  const setEnabled = (enabled: boolean) => {
    const body: Record<string, unknown> = { enabled };
    // The first time AI is switched on, start from the platform's defaults.
    if (enabled && !grant.models.length && data.defaults.modelIds.length)
      body.modelIds = data.defaults.modelIds;
    if (enabled && data.grantedAt === null) body.monthlyBudgetMicros = data.defaults.budgetMicros;
    return save(
      body,
      { enabled },
      enabled ? "AI is on for this workspace" : "AI is off for this workspace",
    ).catch(() => {});
  };

  const models = grant.models;
  const noTools = models.length > 0 && !models.some((m) => m.tools);
  const overBudget =
    grant.monthlyBudgetMicros !== null && data.spendMicros >= grant.monthlyBudgetMicros;
  const names = useMemo(() => new Map(models.map((m) => [m.id, m.name])), [models]);
  const usage = data.usage;

  return (
    <>
      <span id="ai" className="block scroll-mt-20" />
      <Section title="AI">
        {!data.platformEnabled ? (
          <p
            role="status"
            className="mb-3 rounded-[10px] bg-[var(--color-bg-orange)] px-3 py-2.5 text-[13px] leading-[18px]"
          >
            AI is switched off for the whole platform, so this workspace has none right now whatever
            is set below. Turn it back on in{" "}
            <a className="underline" href="/admin/ai">
              AI settings
            </a>
            .
          </p>
        ) : null}
        <SectionNote>
          Decide whether this workspace gets AI, which models it may use and how much it may spend.
          Its admins choose how to use what you grant. Every change is recorded in the activity log
          below.
        </SectionNote>
        <div className="rounded-[12px] bg-[var(--bg-primary)] px-4 shadow-[var(--shadow-card)]">
          <Row
            label="AI in this workspace"
            htmlFor="ws-ai-enabled"
            hint={
              !grant.enabled
                ? "Switched off. Nobody here sees any AI."
                : !models.length
                  ? "Switched on, but no models are chosen, so nobody can use AI yet. Choose some below."
                  : overBudget
                    ? "Switched on, but paused: this month’s budget is used up."
                    : "Members can use AI, within what its admins allow."
            }
          >
            <Switch id="ws-ai-enabled" checked={grant.enabled} onCheckedChange={setEnabled} />
          </Row>

          <Row
            flush={models.length > 0}
            label="Models"
            hint={
              models.length
                ? "The most this workspace can choose from. Its admins can narrow the list."
                : "No models yet. Pick the ones this workspace may use."
            }
          >
            <div className="flex flex-col items-start gap-2 sm:items-end">
              <Button variant="outline" onClick={() => setPicker(true)}>
                {models.length ? `${models.length} models. Change` : "Choose models"}
              </Button>
            </div>
          </Row>
          {models.length ? (
            <div className="border-b border-[var(--border)] pb-3.5">
              <ul className="flex flex-wrap gap-1.5">
                {models.map((m: AiModelRef) => (
                  <li
                    key={m.id}
                    title={`${m.id} · ${formatContext(m.contextLength)} context`}
                    className="inline-flex h-6 max-w-[220px] items-center gap-1.5 rounded-[7px] bg-[var(--bg-hover)] pl-1 pr-2 text-[12px]"
                  >
                    <ProviderGlyph provider={m.provider} name={m.providerName} size={16} />
                    <span className="truncate">{names.get(m.id)}</span>
                    {m.free ? (
                      <span className="text-[11px] text-[var(--text-tertiary)]">Free</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {noTools ? (
                <p role="status" className="mt-2 text-[12px] text-[var(--danger-text)]">
                  None of these models can use tools, so agents have nothing to run on.
                </p>
              ) : null}
            </div>
          ) : null}

          <Row
            label="Monthly budget"
            hint="Spending is counted from the 1st (UTC). When it is reached, AI pauses until the next month or until you raise it."
          >
            <div className="flex flex-col gap-3 sm:items-end">
              <BudgetField
                micros={grant.monthlyBudgetMicros}
                fallbackMicros={data.defaults.budgetMicros ?? 20_000_000}
                onChange={(monthlyBudgetMicros) =>
                  void save({ monthlyBudgetMicros }, { monthlyBudgetMicros }).catch(() => {})
                }
              />
              <SpendMeter
                className="w-full sm:w-[320px]"
                spendMicros={data.spendMicros}
                budgetMicros={grant.monthlyBudgetMicros}
              />
            </div>
          </Row>

          <div className="py-3.5">
            <div className="text-[14px] font-medium">What it may do</div>
            <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
              Caps the workspace's own settings cannot go past.
            </p>
            <ul className="mt-2">
              {CAPS.map((cap) => (
                <li
                  key={cap.key}
                  className="flex items-center justify-between gap-4 border-t border-[var(--border)] py-2 first:border-t-0"
                >
                  <label htmlFor={`cap-${cap.key}`} className="min-w-0">
                    <span className="block text-[14px]">{cap.label}</span>
                    <span className="block text-[12px] text-[var(--text-tertiary)]">
                      {cap.hint}
                    </span>
                  </label>
                  <Switch
                    id={`cap-${cap.key}`}
                    checked={grant.caps[cap.key]}
                    onCheckedChange={(on) =>
                      void save(
                        { caps: { [cap.key]: on } },
                        { caps: { ...grant.caps, [cap.key]: on } },
                      ).catch(() => {})
                    }
                  />
                </li>
              ))}
            </ul>
          </div>
        </div>

        <h3 className="mb-2 mt-6 text-[13px] font-medium">Usage, last 30 days</h3>
        <UsageReport
          summary={usage}
          rangeLabel="Last 30 days"
          modelName={(id) => names.get(id) ?? id.split("/").pop() ?? id}
        />

        <ModelSelectionDialog
          open={picker}
          onOpenChange={setPicker}
          title="Models for this workspace"
          description="The most this workspace can use. Its admins choose from these."
          initial={models.map((m) => m.id)}
          snapshots={models}
          onSave={async (ids) => {
            await save({ modelIds: ids }, {}, `${ids.length} models saved`);
          }}
        />
      </Section>
    </>
  );
}
