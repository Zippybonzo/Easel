"use client";

import { agentModels } from "@/ai/models";
import {
  AI_FEATURES,
  AI_FEATURE_LABELS,
  type AiCaps,
  type AiFeature,
  type AiUnavailableReason,
} from "@/ai/types";
import { useScrollEdges } from "@/database/ui/use-scroll-edges";
import { cn } from "@/lib/cn";
import { SpendMeter } from "@/ui/admin/ai/spend-meter";
import { AiMark } from "@/ui/ai";
import { Button } from "@/ui/button";
import { TeamspaceIconDisplay } from "@/ui/emoji-picker";
import { TriangleAlert } from "@/ui/icons";
import { Select, Switch, Textarea } from "@/ui/inputs";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  SettingsEmpty,
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsSkeleton,
  SettingsTabs,
  SettingsTag,
} from "../primitives";
import { ActivitySettings } from "./activity";
import { ModelsSettings } from "./models";
import { UsageSettings } from "./usage";
import { type AiSettingsData, type SaveAi, useAiSettings } from "./use-ai-settings";

type Tab =
  | "overview"
  | "features"
  | "people"
  | "models"
  | "permissions"
  | "privacy"
  | "instructions"
  | "usage"
  | "activity";

const TABS: { value: Tab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "features", label: "Features" },
  { value: "people", label: "People" },
  { value: "models", label: "Models" },
  { value: "permissions", label: "Permissions" },
  { value: "privacy", label: "Privacy" },
  { value: "instructions", label: "Instructions" },
  { value: "usage", label: "Usage" },
  { value: "activity", label: "Activity" },
];

export const REASON_COPY: Record<AiUnavailableReason, { title: string; body: string }> = {
  not_configured: {
    title: "AI isn’t set up on this Easel",
    body: "A platform admin needs to connect an AI provider before anyone can use it.",
  },
  platform_off: {
    title: "AI is switched off across this Easel",
    body: "A platform admin has turned AI off for every workspace. Your settings are kept and apply again when it comes back.",
  },
  workspace_off: {
    title: "AI isn’t turned on for this workspace",
    body: "Only a platform admin can turn it on, and choose which models and budget this workspace gets. Ask them to enable it. You can set things up here in the meantime.",
  },
  no_models: {
    title: "No models have been chosen yet",
    body: "AI is on, but a platform admin hasn’t picked any models for this workspace. Ask them to add some.",
  },
  role: {
    title: "AI is limited to admins here",
    body: "Your settings keep it to admins, and you are not one.",
  },
  over_budget: {
    title: "This month’s budget is used up",
    body: "AI is paused until the 1st, when the count starts again. A platform admin can raise the budget sooner.",
  },
};

/** What a platform cap or a missing model rules out, in a sentence. Null when the feature is free to switch. */
export function blockedReason(feature: AiFeature, data: AiSettingsData): string | null {
  const { grant, settings } = data;
  const caps: Partial<Record<AiFeature, keyof AiCaps>> = {
    images: "images",
    customAgents: "customAgents",
    connectors: "connectors",
    api: "api",
  };
  const cap = caps[feature];
  if (cap && !grant.caps[cap]) return "A platform admin has turned this off for this workspace.";
  if (!grant.models.length) return null;
  const tools = agentModels(grant, settings.models.agent).length;
  if (feature === "images" && !grant.models.some((m) => m.imageOut))
    return "No image model has been granted to this workspace.";
  if ((feature === "agent" || feature === "qa" || feature === "research") && !tools)
    return "None of the granted models can use tools.";
  if (feature === "customAgents" && !agentModels(grant, settings.models.customAgents).length)
    return "None of the granted models can use tools.";
  if (
    (feature === "writing" || feature === "blocks" || feature === "autofill") &&
    !grant.models.some((m) => !m.imageOut)
  )
    return "No text model has been granted to this workspace.";
  return null;
}

export function AiSettings({ canManage }: { canManage: boolean }) {
  const { data, error, reload, save } = useAiSettings();
  const [tab, setTab] = useState<Tab>("overview");
  // On a phone the tabs scroll sideways; the edge with more past it fades.
  const subtabs = useRef<HTMLDivElement | null>(null);
  useScrollEdges(subtabs, [!!data]);

  if (!canManage) return <SettingsNote>Only workspace admins can manage AI.</SettingsNote>;
  if (error && !data)
    return (
      <SettingsEmpty
        action={
          <Button size="sm" variant="outline" onClick={reload}>
            Try again
          </Button>
        }
      >
        {error}
      </SettingsEmpty>
    );
  if (!data) return <SettingsSkeleton rows={5} />;

  return (
    <>
      <div
        ref={subtabs}
        className="easel-settings-subtabs easel-scroll easel-edge-fade -mx-1 mb-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
      >
        <div className="w-max">
          <SettingsTabs label="AI settings" value={tab} onChange={setTab} tabs={TABS} />
        </div>
      </div>
      <div key={tab} className="easel-fade">
        {tab === "overview" ? <Overview data={data} go={setTab} /> : null}
        {tab === "features" ? <Features data={data} save={save} /> : null}
        {tab === "people" ? <People data={data} save={save} /> : null}
        {tab === "models" ? <ModelsSettings data={data} save={save} /> : null}
        {tab === "permissions" ? <Permissions data={data} save={save} /> : null}
        {tab === "privacy" ? <Privacy data={data} save={save} /> : null}
        {tab === "instructions" ? <Instructions data={data} save={save} /> : null}
        {tab === "usage" ? <UsageSettings data={data} /> : null}
        {tab === "activity" ? <ActivitySettings /> : null}
      </div>
    </>
  );
}

function PendingNote({ data }: { data: AiSettingsData }) {
  if (!data.reason || data.reason === "over_budget") return null;
  return (
    <p className="mb-1 mt-3 rounded-[6px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
      AI isn’t available in this workspace yet, so these choices apply once it is.
    </p>
  );
}

// ---------------------------------------------------------------------------------------------

function Overview({ data, go }: { data: AiSettingsData; go: (tab: Tab) => void }) {
  const { grant, settings, reason } = data;
  const on = reason === null;
  const copy = reason ? REASON_COPY[reason] : null;
  const enabled = AI_FEATURES.filter((f) => settings.features[f] && !blockedReason(f, data));
  const tools = agentModels(grant, settings.models.agent).length;
  const nextMonth = useMemo(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString(
      "en-US",
      { month: "long", day: "numeric", timeZone: "UTC" },
    );
  }, []);
  const featureNames = enabled.map((f) => AI_FEATURE_LABELS[f].label);
  const summary = !grant.models.length
    ? "No models have been granted."
    : `${
        featureNames.length
          ? featureNames.length <= 3
            ? joinWords(featureNames)
            : `${featureNames.slice(0, 2).join(", ")} and ${featureNames.length - 2} more`
          : "No features"
      } ${featureNames.length === 1 ? "is" : "are"} on, with ${grant.models.length} ${grant.models.length === 1 ? "model" : "models"}${
        tools ? ` (${tools} can run agents)` : ""
      }.`;

  return (
    <>
      <div
        role="status"
        className={cn(
          "mt-3 flex items-start gap-3 rounded-[8px] px-4 py-3.5",
          on
            ? "bg-[var(--ai-bg)]"
            : reason === "over_budget"
              ? "bg-[var(--color-bg-orange)]"
              : "bg-[var(--bg-hover)]",
        )}
      >
        <span className="mt-0.5 shrink-0">
          {on ? (
            <AiMark size={20} />
          ) : (
            <TriangleAlert size={18} className="text-[var(--text-secondary)]" aria-hidden />
          )}
        </span>
        <div className="min-w-0">
          <div className="text-[14px] font-medium">{on ? "AI is on" : copy?.title}</div>
          <p className="mt-0.5 max-w-[60ch] text-[13px] leading-[19px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {on ? summary : copy?.body}
          </p>
          {on ? null : grant.models.length ? (
            <p className="mt-1 max-w-[60ch] text-[13px] leading-[19px] text-[var(--text-secondary)]">
              {summary}
            </p>
          ) : null}
        </div>
      </div>

      <SettingsSection title="This month">
        <div className="py-3">
          <SpendMeter spendMicros={data.spendMicros} budgetMicros={grant.monthlyBudgetMicros} />
          <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
            {grant.monthlyBudgetMicros === null
              ? "This workspace has no spending limit."
              : `The budget is set by a platform admin. The count starts again on ${nextMonth}.`}{" "}
            1,000 credits are $1.
          </p>
        </div>
      </SettingsSection>

      <SettingsSection title="What the platform granted">
        <SettingsRow
          label="Models"
          description={
            grant.models.length
              ? "You choose which of these Easel Agent and custom agents offer."
              : "None yet."
          }
          control={
            <Button size="sm" variant="outline" onClick={() => go("models")}>
              {grant.models.length ? `${grant.models.length} models` : "Models"}
            </Button>
          }
        />
        <SettingsRow
          label="Turned off by the platform"
          description={
            capsOff(grant.caps).length
              ? capsOff(grant.caps).join(", ")
              : "Nothing. Every kind of AI is allowed."
          }
        />
      </SettingsSection>
    </>
  );
}

const joinWords = (list: string[]): string =>
  list.length < 2
    ? (list[0] ?? "")
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

const CAP_NAMES: Record<keyof AiCaps, string> = {
  images: "Image generation",
  webSearch: "Web search",
  customAgents: "Custom agents",
  connectors: "Connected tools",
  api: "Agent API",
};

const capsOff = (caps: AiCaps): string[] =>
  (Object.keys(CAP_NAMES) as (keyof AiCaps)[]).filter((k) => !caps[k]).map((k) => CAP_NAMES[k]);

// ---------------------------------------------------------------------------------------------

function Features({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  return (
    <SettingsSection
      title="Features"
      description="Switch off what you don’t want people to use. Anything off disappears from menus and toolbars."
    >
      <PendingNote data={data} />
      {AI_FEATURES.map((feature) => {
        const { label, hint } = AI_FEATURE_LABELS[feature];
        const blocked = blockedReason(feature, data);
        const id = `ai-feature-${feature}`;
        return (
          <SettingsRow
            key={feature}
            label={label}
            htmlFor={id}
            description={
              blocked ? (
                <>
                  {hint}{" "}
                  <span className="text-[var(--text-secondary)]">Unavailable: {blocked}</span>
                </>
              ) : (
                hint
              )
            }
            control={
              <Switch
                id={id}
                checked={!blocked && data.settings.features[feature]}
                disabled={!!blocked}
                onCheckedChange={(on) => void save({ features: { [feature]: on } })}
              />
            }
          />
        );
      })}
    </SettingsSection>
  );
}

function People({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  const { access } = data.settings;
  const audience = [
    { value: "members", label: "Everyone in the workspace" },
    { value: "admins", label: "Only admins" },
  ];
  return (
    <SettingsSection title="People" description="Who can use AI here, and who can set it up.">
      <PendingNote data={data} />
      <SettingsRow
        label="Who can use AI"
        description="People who can’t use AI don’t see it anywhere."
        control={
          <Select
            aria-label="Who can use AI"
            value={access.use}
            options={audience}
            onValueChange={(v) => void save({ access: { use: v as "members" | "admins" } })}
          />
        }
      />
      <SettingsRow
        label="Who can build"
        description="Create and edit custom agents, skills and connected tools."
        control={
          <Select
            aria-label="Who can build agents, skills and connections"
            value={access.build}
            options={audience}
            onValueChange={(v) => void save({ access: { build: v as "members" | "admins" } })}
          />
        }
      />
      <SettingsRow
        label="Guests get writing tools"
        htmlFor="ai-guests"
        description="Guests never get Easel Agent. This lets them use the writing tools on pages they can edit."
        control={
          <Switch
            id="ai-guests"
            checked={access.guests}
            onCheckedChange={(guests) => void save({ access: { guests } })}
          />
        }
      />
    </SettingsSection>
  );
}

function Permissions({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  const p = data.settings.permissions;
  const excluded = new Set(p.excludedTeamspaceIds);
  const webOff = !data.grant.caps.webSearch;
  const flag = (
    key: "createPages" | "editPages" | "editDatabases" | "trash" | "webSearch" | "reviewEdits",
    label: string,
    description: string,
    disabled?: string,
  ) => (
    <SettingsRow
      key={key}
      label={label}
      htmlFor={`ai-perm-${key}`}
      description={
        disabled ? (
          <>
            {description} <span>Unavailable: {disabled}</span>
          </>
        ) : (
          description
        )
      }
      control={
        <Switch
          id={`ai-perm-${key}`}
          checked={!disabled && p[key]}
          disabled={!!disabled}
          onCheckedChange={(on) => void save({ permissions: { [key]: on } })}
        />
      }
    />
  );
  return (
    <>
      <SettingsSection
        title="What AI may do"
        description="AI only ever works with what the person asking can already open and change. These switches narrow it further."
      >
        <PendingNote data={data} />
        {flag("createPages", "Create pages", "Add new pages and database rows.")}
        {flag("editPages", "Edit pages", "Change the content of pages that already exist.")}
        {flag("editDatabases", "Edit databases", "Change properties and rows in databases.")}
        {flag(
          "trash",
          "Move to Trash",
          "Nothing AI does deletes for good. Pages it moves to Trash can be restored.",
          p.reviewEdits ? "AI can’t move pages to Trash while edits are reviewed." : undefined,
        )}
        {flag(
          "webSearch",
          "Search the web",
          "Look things up online while answering.",
          webOff ? "A platform admin has turned web search off." : undefined,
        )}
      </SettingsSection>

      <SettingsSection title="Review">
        {flag(
          "reviewEdits",
          "Review edits before they are applied",
          "When AI may edit pages, its changes to existing pages show up as suggestions that the person accepts or rejects. While this is on, AI can’t rename pages, move them to Trash or add images. New pages are still created straight away, and database rows are still changed as soon as AI writes them.",
        )}
      </SettingsSection>

      <SettingsSection
        title="Teamspaces AI must never use"
        description="AI will not read from or write to these, whoever asks."
      >
        {data.teamspaces.length ? (
          <ul className="py-1">
            {data.teamspaces.map((t) => {
              const on = excluded.has(t.id);
              const id = `ai-ts-${t.id}`;
              return (
                <li
                  key={t.id}
                  className="flex min-h-[40px] items-center gap-2.5 border-b border-[var(--border)] last:border-b-0"
                >
                  <label
                    htmlFor={id}
                    className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-[14px]"
                  >
                    <span className="flex w-5 shrink-0 justify-center text-[var(--text-secondary)]">
                      <TeamspaceIconDisplay icon={t.icon} size={16} />
                    </span>
                    <span className="min-w-0 truncate">{t.name}</span>
                    {t.access !== "open" ? (
                      <SettingsTag>{t.access === "private" ? "Private" : "Closed"}</SettingsTag>
                    ) : null}
                  </label>
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    {on ? "Off limits" : ""}
                  </span>
                  <Switch
                    id={id}
                    checked={on}
                    onCheckedChange={(next) =>
                      void save({
                        permissions: {
                          excludedTeamspaceIds: next
                            ? [...p.excludedTeamspaceIds, t.id]
                            : p.excludedTeamspaceIds.filter((x) => x !== t.id),
                        },
                      })
                    }
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <SettingsNote>This workspace has no teamspaces yet.</SettingsNote>
        )}
      </SettingsSection>
    </>
  );
}

function Privacy({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  const zdr = data.settings.privacy.zeroRetention;
  return (
    <>
      <SettingsSection title="Retention">
        <PendingNote data={data} />
        <SettingsRow
          label="Zero data retention"
          htmlFor="ai-zdr"
          description="Only use providers that keep nothing: no prompts, no answers. Some models, including most free ones, become unavailable, and answers may be slower."
          control={
            <Switch
              id="ai-zdr"
              checked={zdr}
              onCheckedChange={(zeroRetention) => void save({ privacy: { zeroRetention } })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="What is sent to providers">
        <div className="space-y-4 py-3 text-[14px] leading-[21px]">
          <div>
            <div className="mb-1 font-medium">Sent with a request</div>
            <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
              <li>What the person typed, and the conversation so far.</li>
              <li>
                The text of pages, rows and search results the person asked AI to use, or that an
                agent opens on their behalf. Never more than that person can already open.
              </li>
              <li>Instructions from this workspace and from the agent being used.</li>
              <li>
                An anonymous code for the person, so the provider can spot abuse. Never a name or
                email.
              </li>
            </ul>
          </div>
          <div>
            <div className="mb-1 font-medium">Never sent</div>
            <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
              <li>Passwords, sign-in details, API tokens or the secrets of connected tools.</li>
              <li>
                Pages the person can’t open, other workspaces, or teamspaces you’ve put off limits.
              </li>
            </ul>
          </div>
          <p className="text-[var(--text-secondary)]">
            Requests go through OpenRouter to the company that runs the model.{" "}
            {zdr
              ? "With zero data retention on, only providers that keep nothing are used."
              : "Unless zero data retention is on, a provider may keep requests under its own policy."}{" "}
            Easel does not log prompts or page text. Conversations with Easel Agent are saved in
            this workspace so people can pick them up again.
          </p>
        </div>
      </SettingsSection>
    </>
  );
}

const LIMIT = 4000;

function Instructions({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  const saved = data.settings.instructions;
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  // The text last sent. Only a field that still holds it takes the saved value; anything typed
  // while a save was in flight stays put.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    setText((current) => (sent.current === null || current === sent.current ? saved : current));
  }, [saved]);
  const dirty = text !== saved;
  const left = LIMIT - text.length;
  const commit = async () => {
    const value = text;
    sent.current = value;
    setBusy(true);
    await save({ instructions: value }, "Instructions saved", { optimistic: false });
    setBusy(false);
  };
  return (
    <SettingsSection
      title="Instructions"
      description="Guidance every agent here follows: tone, words to use, how your team works. Keep it short; it’s sent with every request."
    >
      <PendingNote data={data} />
      <div className="py-3">
        <label htmlFor="ai-instructions" className="sr-only">
          Workspace instructions
        </label>
        <Textarea
          id="ai-instructions"
          rows={9}
          maxLength={LIMIT}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && dirty && !busy) {
              e.preventDefault();
              void commit();
            }
          }}
          placeholder={
            "Write in plain language. We are a small design studio.\nUse British spelling.\nAlways link to the source page when you quote it."
          }
          className="min-h-[160px] leading-[21px]"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span
            className={cn(
              "text-[12px] tabular-nums",
              left < 200 ? "text-[var(--danger-text)]" : "text-[var(--text-tertiary)]",
            )}
            aria-live="polite"
          >
            {text.length.toLocaleString("en-US")} of {LIMIT.toLocaleString("en-US")}
          </span>
          <span className="flex items-center gap-2">
            {dirty ? (
              <Button variant="subtle" disabled={busy} onClick={() => setText(saved)}>
                Revert
              </Button>
            ) : null}
            <Button variant="primary" disabled={!dirty} loading={busy} onClick={commit}>
              Save
            </Button>
          </span>
        </div>
      </div>
    </SettingsSection>
  );
}
