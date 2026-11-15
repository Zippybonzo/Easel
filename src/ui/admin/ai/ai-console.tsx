"use client";

import { formatMicros } from "@/ai/models";
import { ApiError, api } from "@/lib/fetcher";
import { AiMark } from "@/ui/ai";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ArrowUpRight, Building2, Check, Copy, RefreshCw, TriangleAlert } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, FilterTabs, Section, SectionNote, Stat } from "../common";
import { Table, Td, Th, Tr, linkClass, outlineLinkClass } from "../table";
import { BudgetField } from "./budget-field";
import { ModelSelectionDialog } from "./selection-dialog";
import { SpendMeter } from "./spend-meter";
import type { AdminAiWorkspaceRow, KeyStatus, PlatformAi } from "./types";

const SETUP_COMMAND = "npx wrangler secret put OPENROUTER_API_KEY";

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-[12px] bg-[var(--bg-primary)] px-4 py-3.5 shadow-[var(--shadow-card)] ${className ?? ""}`}
    >
      {children}
    </div>
  );
}

function ProviderStatus() {
  const { toast } = useToast();
  const [key, setKey] = useState<KeyStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);

  const check = useCallback(() => {
    setChecking(true);
    setFailed(false);
    api<{ key: KeyStatus }>("/api/admin/ai?only=key")
      .then((r) => setKey(r.key))
      .catch(() => setFailed(true))
      .finally(() => setChecking(false));
  }, []);
  useEffect(check, [check]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SETUP_COMMAND);
      toast("Command copied");
    } catch {
      toast("Could not copy. Select the command and copy it yourself.", { tone: "error" });
    }
  };

  if (key && !key.configured)
    return (
      <Panel className="!bg-[var(--color-bg-orange)] !shadow-none">
        <div className="flex items-start gap-2.5">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium">AI is not set up</div>
            <p className="mt-0.5 max-w-[60ch] text-[13px] leading-[19px] [text-wrap:pretty]">
              Easel needs an OpenRouter API key to talk to models. Add it as a secret on the Worker,
              then deploy, and this page will show the key as working. The key is never shown or
              entered here.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <code className="max-w-full truncate rounded-[6px] bg-[var(--bg-primary)] px-2 py-1 font-mono text-[12px]">
                {SETUP_COMMAND}
              </code>
              <Button size="sm" variant="outline" onClick={copy}>
                <Copy size={14} />
                Copy
              </Button>
              <Button size="sm" variant="subtle" onClick={check} loading={checking}>
                Check again
              </Button>
            </div>
          </div>
        </div>
      </Panel>
    );

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-[180px] items-center gap-2.5">
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-[10px] ${key?.ok ? "bg-[var(--color-bg-green)]" : "bg-[var(--bg-hover)]"}`}
          >
            {key?.ok ? (
              <Check size={16} aria-hidden />
            ) : failed || (key && !key.ok) ? (
              <TriangleAlert size={16} aria-hidden />
            ) : (
              <AiMark size={16} working />
            )}
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-medium">
              {!key && !failed
                ? "Checking the key"
                : key?.ok
                  ? "OpenRouter is connected"
                  : "OpenRouter did not accept the key"}
            </div>
            <div className="truncate text-[12px] text-[var(--text-secondary)]">
              {key?.ok
                ? (key.label ?? "API key")
                : failed
                  ? "The check itself failed. Try again."
                  : (key?.error ?? "Asking OpenRouter")}
            </div>
          </div>
        </div>
        {key?.ok ? (
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
            <div>
              <dt className="text-[12px] text-[var(--text-tertiary)]">Spent on this key</dt>
              <dd className="font-medium tabular-nums">
                {key.usage === null ? "Unknown" : formatMicros(key.usage * 1_000_000)}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-tertiary)]">Key limit</dt>
              <dd className="font-medium tabular-nums">
                {key.limit === null ? "No limit" : formatMicros(key.limit * 1_000_000)}
                {key.limitRemaining !== null ? (
                  <span className="font-normal text-[var(--text-tertiary)]">
                    {" "}
                    · {formatMicros(key.limitRemaining * 1_000_000)} left
                  </span>
                ) : null}
              </dd>
            </div>
            {key.freeTier ? (
              <div>
                <dt className="text-[12px] text-[var(--text-tertiary)]">Plan</dt>
                <dd className="font-medium">Free tier</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={check}
          loading={checking}
          aria-label="Check the key again"
        >
          {checking ? null : <RefreshCw size={14} />}
          Check
        </Button>
      </div>
      {key && !key.ok && key.configured && key.error ? (
        <p role="alert" className="mt-2.5 text-[13px] text-[var(--danger-text)]">
          {key.error} Replace the secret with{" "}
          <code className="font-mono text-[12px]">{SETUP_COMMAND}</code> if the key has been
          revoked.
        </p>
      ) : null}
    </Panel>
  );
}

function PlatformSettings({
  platform,
  onChange,
}: { platform: PlatformAi; onChange: (next: PlatformAi) => void }) {
  const { toast } = useToast();
  const [picker, setPicker] = useState(false);

  const save = async (patch: Partial<PlatformAi>) => {
    const before = platform;
    onChange({ ...platform, ...patch });
    try {
      const res = await api<{ platform: PlatformAi }>("/api/admin/ai", {
        method: "PUT",
        json: patch,
      });
      onChange(res.platform);
      toast("Saved");
    } catch (e) {
      onChange(before);
      toast(e instanceof ApiError ? e.message : "Could not save. Try again.", { tone: "error" });
    }
  };

  return (
    <>
      <Panel className="divide-y divide-[var(--border)] !py-0">
        <div className="flex items-start justify-between gap-6 py-3.5">
          <div className="min-w-0">
            <label htmlFor="platform-ai" className="text-[14px] font-medium">
              AI on this Easel
            </label>
            <p className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
              The master switch. Turning it off hides AI everywhere without touching any workspace's
              settings, so it comes back exactly as it was.
            </p>
          </div>
          <Switch
            id="platform-ai"
            checked={platform.enabled}
            onCheckedChange={(enabled) => void save({ enabled })}
          />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3.5">
          <div className="min-w-0">
            <div className="text-[14px] font-medium">Default models</div>
            <p className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
              Pre-selected the first time AI is turned on for a workspace. You can still change a
              workspace's models afterwards.
            </p>
          </div>
          <Button variant="outline" onClick={() => setPicker(true)}>
            {platform.defaultModelIds.length
              ? `${platform.defaultModelIds.length} selected. Change`
              : "Choose models"}
          </Button>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-3.5">
          <div className="min-w-0">
            <div className="text-[14px] font-medium">Default monthly budget</div>
            <p className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
              Filled in for a workspace the first time it gets AI. Spending stops when a workspace
              reaches its own budget.
            </p>
          </div>
          <BudgetField
            micros={platform.defaultBudgetMicros}
            onChange={(defaultBudgetMicros) => void save({ defaultBudgetMicros })}
          />
        </div>
      </Panel>
      <ModelSelectionDialog
        open={picker}
        onOpenChange={setPicker}
        title="Default models"
        description="Pre-selected when AI is first turned on for a workspace."
        initial={platform.defaultModelIds}
        saveLabel="Save defaults"
        onSave={async (ids) => {
          const res = await api<{ platform: PlatformAi }>("/api/admin/ai", {
            method: "PUT",
            json: { defaultModelIds: ids },
          });
          onChange(res.platform);
          toast("Default models saved");
        }}
      />
    </>
  );
}

type Filter = "all" | "on" | "off";

function WorkspaceTable({ rows }: { rows: AdminAiWorkspaceRow[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(
    () => rows.filter((r) => (filter === "all" ? true : filter === "on" ? r.enabled : !r.enabled)),
    [rows, filter],
  );
  const on = rows.filter((r) => r.enabled).length;
  const tabs = [
    { value: "all", label: "All", count: rows.length },
    { value: "on", label: "AI on", count: on },
    { value: "off", label: "AI off", count: rows.length - on },
  ] as const;
  return (
    <>
      <div
        className="mb-3 flex items-center gap-0.5"
        role="tablist"
        aria-label="Workspace AI state"
      >
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={filter === t.value}
            onClick={() => setFilter(t.value)}
            className={`easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)] ${filter === t.value ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"}`}
          >
            {t.label}
            <span className="text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
              {t.count}
            </span>
          </button>
        ))}
      </div>
      {shown.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Workspace</Th>
              <Th>AI</Th>
              <Th className="hidden text-right sm:table-cell">Models</Th>
              <Th className="min-w-[160px]">This month</Th>
              <Th>
                <span className="sr-only">Open</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((w) => (
              <Tr key={w.id} className="!h-[52px]">
                <Td className="max-w-[260px]">
                  <Link
                    href={`/admin/workspaces/${w.id}#ai`}
                    className={`${linkClass} block truncate`}
                    title={w.name}
                  >
                    {w.name}
                  </Link>
                  <span className="block truncate font-mono text-[12px] text-[var(--text-tertiary)]">
                    /w/{w.slug}
                    {w.status !== "active" ? ` · ${w.status}` : ""}
                  </span>
                </Td>
                <Td>
                  <Badge tone={w.enabled ? "active" : "withdrawn"}>
                    {w.enabled ? "On" : "Off"}
                  </Badge>
                </Td>
                <Td className="hidden text-right sm:table-cell">
                  {w.modelCount ? (
                    w.modelCount
                  ) : (
                    <span
                      className={
                        w.enabled ? "text-[var(--danger-text)]" : "text-[var(--text-tertiary)]"
                      }
                      title={
                        w.enabled
                          ? "AI is on, but nobody can use it until models are chosen."
                          : undefined
                      }
                    >
                      None
                    </span>
                  )}
                </Td>
                <Td>
                  {w.enabled || w.spendMicros > 0 ? (
                    <SpendMeter spendMicros={w.spendMicros} budgetMicros={w.budgetMicros} compact />
                  ) : (
                    <span className="text-[var(--text-tertiary)]">—</span>
                  )}
                </Td>
                <Td className="text-right">
                  <Link
                    href={`/admin/workspaces/${w.id}#ai`}
                    className="easel-hover inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    aria-label={`Manage AI for ${w.name}`}
                  >
                    Manage
                    <ArrowUpRight size={12} aria-hidden />
                  </Link>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <EmptyState
          compact
          icon={<Building2 size={16} />}
          title={
            !rows.length
              ? "No workspaces yet"
              : filter === "on"
                ? "No workspace has AI yet"
                : "Every workspace has AI"
          }
          description={
            !rows.length
              ? "Workspaces appear here once they exist."
              : filter === "on"
                ? "Open a workspace and switch AI on to get started."
                : "Nothing is switched off."
          }
        />
      )}
    </>
  );
}

export function AiConsole({
  initialPlatform,
  workspaces,
}: {
  initialPlatform: PlatformAi;
  workspaces: AdminAiWorkspaceRow[];
}) {
  const [platform, setPlatform] = useState(initialPlatform);
  const spent = workspaces.reduce((sum, w) => sum + w.spendMicros, 0);
  const on = workspaces.filter((w) => w.enabled).length;
  return (
    <>
      <Section title="Provider">
        <ProviderStatus />
      </Section>

      <Section title="This month">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Workspaces with AI" value={on} hint={`of ${workspaces.length}`} />
          <Stat label="Spent across workspaces" value={formatMicros(spent)} hint="Month to date" />
          <Stat
            label="Platform switch"
            value={platform.enabled ? "On" : "Off"}
            hint={platform.enabled ? "People can use AI" : "AI is hidden everywhere"}
          />
          <Stat
            label="Model catalog"
            value="Browse"
            hint="Search and compare"
            href="/admin/ai/models"
          />
        </div>
      </Section>

      <Section title="Platform settings">
        <PlatformSettings platform={platform} onChange={setPlatform} />
      </Section>

      <Section
        title="Workspaces"
        actions={
          <Link href="/admin/ai/models" className={outlineLinkClass.replace("h-8", "h-7")}>
            Browse models
          </Link>
        }
      >
        <SectionNote>
          Choose which workspaces get AI, with which models and how much they may spend. Open one to
          change it.
        </SectionNote>
        <WorkspaceTable rows={workspaces} />
      </Section>
    </>
  );
}

export function AiConsoleSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-16 rounded-[12px]" />
      <Skeleton className="h-48 rounded-[12px]" />
    </div>
  );
}
