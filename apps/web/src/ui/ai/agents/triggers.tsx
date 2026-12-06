"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import type { AgentTrigger } from "@/server/db/schema";
import { Button } from "@/ui/button";
import {
  Clock,
  Copy,
  Eye,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  Webhook,
  Zap,
} from "@/ui/icons";
import { Input, Select, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import {
  AGENT_LIMITS,
  TRIGGER_TYPES,
  WEEKDAYS,
  browserTimezone,
  isTimeZone,
  newTriggerId,
  triggerSummary,
} from "./lib";
import { PagePicker, Pill, useTeamspaces } from "./pickers";

/** A select inside an expanded trigger: it reads as a field, with the one inset outline. */
const fieldSelect = "mt-1 h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]";
const fieldLabel = "block text-[12px] text-[var(--text-secondary)]";

const hourOptions = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`,
}));

/** Titles of pages the triggers refer to, looked up once. */
function usePageTitles(ids: string[]): Record<string, string> {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const key = ids.join(",");
  useEffect(() => {
    for (const id of ids)
      if (!(id in titles))
        void apiGet<{ title: string }>(`/api/pages/${id}?summary=1`)
          .then((p) => setTitles((t) => ({ ...t, [id]: p.title || "Untitled" })))
          .catch(() => setTitles((t) => ({ ...t, [id]: "A page you can’t open" })));
  }, [key]);
  return titles;
}

const makeTrigger = (kind: (typeof TRIGGER_TYPES)[number]["type"]): AgentTrigger => {
  const id = newTriggerId();
  switch (kind) {
    case "schedule":
      return {
        id,
        type: "schedule",
        every: "week",
        weekday: 1,
        hour: 9,
        timezone: browserTimezone(),
      };
    case "checkin":
      return {
        id,
        type: "schedule",
        every: "weekday",
        hour: 9,
        timezone: browserTimezone(),
        checkIn: true,
      };
    case "row_created":
    case "row_updated":
      return { id, type: kind, databaseId: "" };
    case "page_created":
    case "page_updated":
      return { id, type: kind };
    case "comment_mention":
      return { id, type: "comment_mention" };
    case "webhook":
      return { id, type: "webhook" };
    case "watch":
      return {
        id,
        type: "watch",
        targets: { pageIds: [], databaseIds: [], teamspaceIds: [] },
        cadence: "soon",
      };
  }
};

type WatchTrigger = Extract<AgentTrigger, { type: "watch" }>;

/**
 * What a watch looks at, how often it looks, and what the person wants to hear about. The
 * pickers are the ones the rest of the editor uses; whatever is chosen is still limited to what
 * the agent may reach.
 */
function WatchFields({
  t,
  set,
  titles,
  teamspaceName,
  teamspaces,
}: {
  t: WatchTrigger;
  set: (t: AgentTrigger) => void;
  titles: Record<string, string>;
  teamspaceName: (id: string) => string | undefined;
  teamspaces: { id: string; name: string }[];
}) {
  const { pageIds, databaseIds, teamspaceIds } = t.targets;
  const setTargets = (next: Partial<WatchTrigger["targets"]>) =>
    set({ ...t, targets: { ...t.targets, ...next } });
  const zoneProblem = !!t.timezone?.trim() && !isTimeZone(t.timezone.trim());
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {pageIds.map((id) => (
            <Pill
              key={id}
              label="Stop watching this page"
              onRemove={() => setTargets({ pageIds: pageIds.filter((x) => x !== id) })}
            >
              {titles[id] ?? "…"}
            </Pill>
          ))}
          <PagePicker
            kinds={["page"]}
            label="Page"
            exclude={pageIds}
            onPick={(p) => setTargets({ pageIds: [...pageIds, p.id] })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {databaseIds.map((id) => (
            <Pill
              key={id}
              label="Stop watching this database"
              onRemove={() => setTargets({ databaseIds: databaseIds.filter((x) => x !== id) })}
            >
              {titles[id] ?? "…"}
            </Pill>
          ))}
          <PagePicker
            kinds={["database"]}
            label="Database"
            exclude={databaseIds}
            onPick={(p) => setTargets({ databaseIds: [...databaseIds, p.id] })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {teamspaceIds.map((id) => (
            <Pill
              key={id}
              label="Stop watching this teamspace"
              onRemove={() => setTargets({ teamspaceIds: teamspaceIds.filter((x) => x !== id) })}
            >
              {teamspaceName(id) ?? "Teamspace"}
            </Pill>
          ))}
          <Menu>
            <MenuTrigger asChild>
              <Button size="sm" variant="subtle" className="h-8 sm:h-7">
                <Plus size={14} /> Teamspace
              </Button>
            </MenuTrigger>
            <MenuContent align="start">
              {teamspaces
                .filter((ts) => !teamspaceIds.includes(ts.id))
                .map((ts) => (
                  <MenuItem
                    key={ts.id}
                    onSelect={() => setTargets({ teamspaceIds: [...teamspaceIds, ts.id] })}
                  >
                    {ts.name}
                  </MenuItem>
                ))}
              {teamspaces.every((ts) => teamspaceIds.includes(ts.id)) ? (
                <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
                  No more teamspaces.
                </div>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
        <p className="text-[12px] text-[var(--text-tertiary)]">
          A page includes everything inside it; a database, its rows. Only what the agent may reach
          is ever looked at.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={fieldLabel}>
          Looks
          <Select
            className={fieldSelect}
            value={t.cadence}
            onValueChange={(v) =>
              set({
                ...t,
                cadence: v as WatchTrigger["cadence"],
                hour: v === "daily" ? (t.hour ?? 9) : undefined,
                timezone: v === "daily" ? (t.timezone ?? browserTimezone()) : undefined,
              })
            }
            options={[
              { value: "soon", label: "Soon after changes settle" },
              { value: "hourly", label: "Once an hour" },
              { value: "daily", label: "Once a day" },
            ]}
            aria-label="How often it looks"
          />
        </label>
        {t.cadence === "daily" ? (
          <label className={fieldLabel}>
            At
            <Select
              className={fieldSelect}
              value={String(t.hour ?? 9)}
              onValueChange={(v) => set({ ...t, hour: Number(v) })}
              options={hourOptions}
              aria-label="Time of day"
            />
          </label>
        ) : null}
      </div>
      {t.cadence === "daily" ? (
        <label className={fieldLabel}>
          Timezone
          <Input
            className="mt-1"
            list="watch-timezones"
            value={t.timezone ?? ""}
            onChange={(e) => set({ ...t, timezone: e.target.value })}
            placeholder={browserTimezone()}
            aria-label="Timezone"
            aria-invalid={zoneProblem}
          />
          {zoneProblem ? (
            <span role="alert" className="mt-1 block text-[12px] text-[var(--danger-text)]">
              That isn’t a time zone we know. Pick one from the list, like Europe/London.
            </span>
          ) : null}
          <datalist id="watch-timezones">
            {(typeof Intl.supportedValuesOf === "function"
              ? Intl.supportedValuesOf("timeZone")
              : []
            ).map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </label>
      ) : null}
      <p className="text-[12px] text-[var(--text-tertiary)]">
        {t.cadence === "soon"
          ? "It looks once the changes have been quiet for a few minutes, never on every edit."
          : "It gathers everything that changed since the last look into one digest."}{" "}
        A quick first look decides whether anything is worth reaching out about, so a quiet stretch
        costs almost nothing. Changes made by agents don’t count.
      </p>
      <label className={fieldLabel}>
        Tell me when… (optional)
        <Textarea
          className="mt-1 min-h-[60px]"
          value={t.what ?? ""}
          onChange={(e) => set({ ...t, what: e.target.value || undefined })}
          placeholder="the launch date moves, or a task is marked blocked"
          maxLength={1000}
        />
        <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
          Leave it empty to follow the agent’s instructions. To message people, switch on “Message
          agents and people” below.
        </span>
      </label>
    </div>
  );
}

function ScheduleFields({
  t,
  set,
}: { t: Extract<AgentTrigger, { type: "schedule" }>; set: (t: AgentTrigger) => void }) {
  const zones =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const zoneProblem = !!t.timezone?.trim() && !isTimeZone(t.timezone.trim());
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={fieldLabel}>
        Repeats
        <Select
          className={fieldSelect}
          value={t.every}
          onValueChange={(v) =>
            set({
              ...t,
              every: v as typeof t.every,
              hour: v === "hour" ? undefined : (t.hour ?? 9),
              weekday: v === "week" ? (t.weekday ?? 1) : undefined,
              day: v === "month" ? (t.day ?? 1) : undefined,
            })
          }
          options={[
            { value: "hour", label: "Every hour" },
            { value: "day", label: "Every day" },
            { value: "weekday", label: "Every weekday" },
            { value: "week", label: "Every week" },
            { value: "month", label: "Every month" },
          ]}
          aria-label="Repeats"
        />
      </label>
      {t.every === "week" ? (
        <label className={fieldLabel}>
          On
          <Select
            className={fieldSelect}
            value={String(t.weekday ?? 1)}
            onValueChange={(v) => set({ ...t, weekday: Number(v) })}
            options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))}
            aria-label="Day of the week"
          />
        </label>
      ) : null}
      {t.every === "month" ? (
        <label className={fieldLabel}>
          On day
          <Select
            className={fieldSelect}
            value={String(t.day ?? 1)}
            onValueChange={(v) => set({ ...t, day: Number(v) })}
            options={Array.from({ length: 31 }, (_, i) => ({
              value: String(i + 1),
              label: String(i + 1),
            }))}
            aria-label="Day of the month"
          />
        </label>
      ) : null}
      {t.every !== "hour" ? (
        <label className={fieldLabel}>
          At
          <Select
            className={fieldSelect}
            value={String(t.hour ?? 9)}
            onValueChange={(v) => set({ ...t, hour: Number(v) })}
            options={hourOptions}
            aria-label="Time of day"
          />
        </label>
      ) : null}
      {t.every !== "hour" ? (
        <label className={fieldLabel}>
          Timezone
          <Input
            className="mt-1"
            list="agent-timezones"
            value={t.timezone ?? ""}
            onChange={(e) => set({ ...t, timezone: e.target.value })}
            placeholder={browserTimezone()}
            aria-label="Timezone"
            aria-invalid={zoneProblem}
          />
          {zoneProblem ? (
            <span role="alert" className="mt-1 block text-[12px] text-[var(--danger-text)]">
              That isn’t a time zone we know. Pick one from the list, like Europe/London.
            </span>
          ) : (
            <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
              Leave it empty to use {browserTimezone()}.
            </span>
          )}
          <datalist id="agent-timezones">
            {zones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </label>
      ) : null}
    </div>
  );
}

function WebhookBox({
  agentId,
  hasWebhook,
  onChanged,
}: { agentId: string | null; hasWebhook: boolean; onChanged: (has: boolean) => void }) {
  const { toast } = useToast();
  const [shown, setShown] = useState<{ url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied`);
    } catch {
      toast("Couldn’t copy. Select it and copy by hand.", { tone: "error" });
    }
  };
  const make = async () => {
    if (!agentId) return;
    setBusy(true);
    try {
      const res = await apiPost<{ url: string }>(`/api/ai/agents/${agentId}/webhook`);
      setShown({
        url: res.url.startsWith("http") ? res.url : `${window.location.origin}${res.url}`,
      });
      onChanged(true);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t make the address.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const curl = shown
    ? `curl -X POST '${shown.url}' \\\n  -H 'content-type: application/json' \\\n  -d '{"event":"deploy","status":"failed"}'`
    : "";
  if (!agentId)
    return (
      <p className="text-[13px] text-[var(--text-secondary)]">
        Save the agent first, then make its web address here.
      </p>
    );
  return (
    <div className="space-y-2">
      {shown ? (
        <>
          <p className="text-[13px] text-[var(--text-secondary)]">
            This is the only time the address is shown. Anyone who has it can start this agent, so
            keep it private.
          </p>
          <div className="flex items-center gap-1.5">
            <Input
              readOnly
              value={shown.url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Webhook address"
              className="font-mono text-[12px]"
            />
            <Button size="md" onClick={() => copy(shown.url, "Address")}>
              <Copy size={14} /> Copy
            </Button>
          </div>
          <pre className="easel-scroll overflow-x-auto rounded-[6px] bg-[var(--bg-hover)] p-2.5 font-mono text-[12px] leading-[18px]">
            {curl}
          </pre>
          <Button size="sm" variant="subtle" onClick={() => copy(curl, "Command")}>
            <Copy size={13} /> Copy the example
          </Button>
        </>
      ) : hasWebhook ? (
        <p className="text-[13px] text-[var(--text-secondary)]">
          A web address is set up. For safety it can’t be shown again; make a new one if you’ve lost
          it. The old one stops working.
        </p>
      ) : (
        <p className="text-[13px] text-[var(--text-secondary)]">
          Other tools send a request to a private address and the body is handed to the agent as
          data.
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="subtle" loading={busy} onClick={make}>
          {hasWebhook || shown ? <RotateCw size={13} /> : <Plus size={13} />}{" "}
          {hasWebhook || shown ? "Make a new address" : "Make web address"}
        </Button>
        {hasWebhook || shown ? (
          <Button
            size="sm"
            variant="danger"
            onClick={async () => {
              try {
                await apiDelete(`/api/ai/agents/${agentId}/webhook`);
              } catch (e) {
                toast(e instanceof ApiError ? e.message : "Couldn’t turn the address off.", {
                  tone: "error",
                });
                return;
              }
              setShown(null);
              onChanged(false);
            }}
          >
            Turn off
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function TriggersEditor({
  triggers,
  onChange,
  agentId,
  hasWebhook,
  onWebhookChange,
}: {
  triggers: AgentTrigger[];
  onChange: (next: AgentTrigger[]) => void;
  agentId: string | null;
  hasWebhook: boolean;
  onWebhookChange: (has: boolean) => void;
}) {
  const teamspaces = useTeamspaces();
  const pageIds = triggers
    .flatMap((t) =>
      t.type === "row_created" || t.type === "row_updated"
        ? [t.databaseId]
        : (t.type === "page_created" || t.type === "page_updated") && t.parentPageId
          ? [t.parentPageId]
          : t.type === "watch"
            ? [...t.targets.pageIds, ...t.targets.databaseIds]
            : [],
    )
    .filter(Boolean);
  const titles = usePageTitles(pageIds);
  const [open, setOpen] = useState<string | null>(null);
  const names = {
    teamspace: (id: string) => teamspaces?.find((t) => t.id === id)?.name,
    database: (id: string) => titles[id],
    page: (id: string) => titles[id],
  };
  const update = (t: AgentTrigger) => onChange(triggers.map((x) => (x.id === t.id ? t : x)));

  return (
    <div>
      {triggers.length === 0 ? (
        <p className="px-2 pb-1 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
          With no triggers it runs only when someone asks it, in chat or where it is embedded.
        </p>
      ) : null}
      <ul className="flex flex-col">
        {triggers.map((t) => {
          const isOpen = open === t.id;
          const Icon =
            t.type === "schedule"
              ? Clock
              : t.type === "webhook"
                ? Webhook
                : t.type === "watch"
                  ? Eye
                  : Zap;
          const sentence = triggerSummary(t, names);
          return (
            <li key={t.id}>
              <div className="group relative flex items-center">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : t.id)}
                  className={cn(
                    "easel-hover flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[6px] py-1.5 pl-2 pr-11 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]",
                    isOpen && "bg-[var(--bg-hover)]",
                  )}
                >
                  <Icon size={16} className="shrink-0 text-[var(--text-tertiary)]" />
                  <span className="min-w-0 flex-1 text-[14px] leading-[1.4] [overflow-wrap:anywhere]">
                    {sentence}
                  </span>
                </button>
                <div className="absolute right-1">
                  <Menu>
                    <MenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`More for: ${sentence}`}
                        className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem
                        icon={<Pencil size={15} />}
                        onSelect={() => setOpen(isOpen ? null : t.id)}
                      >
                        {isOpen ? "Close" : "Edit"}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        destructive
                        icon={<Trash2 size={15} />}
                        onSelect={() => onChange(triggers.filter((x) => x.id !== t.id))}
                      >
                        Remove
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                </div>
              </div>
              {isOpen ? (
                <div className="ai-rise ml-[18px] mt-1 space-y-3 border-l border-[var(--border)] py-2 pl-5 pr-2">
                  {t.type === "schedule" ? <ScheduleFields t={t} set={update} /> : null}
                  {t.type === "watch" ? (
                    <WatchFields
                      t={t}
                      set={update}
                      titles={titles}
                      teamspaceName={names.teamspace}
                      teamspaces={teamspaces ?? []}
                    />
                  ) : null}
                  {t.type === "page_created" || t.type === "page_updated" ? (
                    <div className="space-y-2">
                      <label className={fieldLabel}>
                        Where
                        <Select
                          className={fieldSelect}
                          value={t.teamspaceId ?? "any"}
                          onValueChange={(v) =>
                            update({ ...t, teamspaceId: v === "any" ? null : v })
                          }
                          options={[
                            { value: "any", label: "Anywhere I can reach" },
                            ...(teamspaces ?? []).map((ts) => ({ value: ts.id, label: ts.name })),
                          ]}
                          aria-label="Teamspace"
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] text-[var(--text-secondary)]">Only under</span>
                        {t.parentPageId ? (
                          <Pill
                            onRemove={() => update({ ...t, parentPageId: null })}
                            label="Remove page filter"
                          >
                            {titles[t.parentPageId] ?? "…"}
                          </Pill>
                        ) : (
                          <PagePicker
                            kinds={["page"]}
                            label="Choose a page"
                            onPick={(p) => update({ ...t, parentPageId: p.id })}
                          />
                        )}
                      </div>
                      {t.type === "page_updated" ? (
                        <p className="text-[12px] text-[var(--text-tertiary)]">
                          It runs once a page has stopped changing for a minute, never on every
                          keystroke.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {t.type === "row_created" || t.type === "row_updated" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] text-[var(--text-secondary)]">Database</span>
                      {t.databaseId ? (
                        <Pill
                          onRemove={() => update({ ...t, databaseId: "" })}
                          label="Choose another database"
                        >
                          {titles[t.databaseId] ?? "…"}
                        </Pill>
                      ) : (
                        <PagePicker
                          kinds={["database"]}
                          label="Choose a database"
                          onPick={(p) => update({ ...t, databaseId: p.id })}
                        />
                      )}
                    </div>
                  ) : null}
                  {t.type === "comment_mention" ? (
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      This isn’t needed any more: any agent can be mentioned in a comment, and
                      answers as set under Conversations. You can remove it.
                    </p>
                  ) : null}
                  {t.type === "webhook" ? (
                    <WebhookBox
                      agentId={agentId}
                      hasWebhook={hasWebhook}
                      onChanged={onWebhookChange}
                    />
                  ) : null}
                  {t.type === "schedule" && t.checkIn ? (
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      A check-in looks at what the agent is responsible for and acts only if
                      something needs it. When nothing does, it stays silent: no notification and no
                      conversation.
                    </p>
                  ) : null}
                  {t.type !== "webhook" && t.type !== "watch" ? (
                    <label className={fieldLabel}>
                      {t.type === "schedule" && t.checkIn
                        ? "What to look at (optional)"
                        : "What to do this time (optional)"}
                      <Textarea
                        className="mt-1 min-h-[60px]"
                        value={t.prompt ?? ""}
                        onChange={(e) => update({ ...t, prompt: e.target.value || undefined })}
                        placeholder="Leave empty to follow its instructions."
                        maxLength={2000}
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Menu>
        <MenuTrigger asChild>
          <Button
            size="sm"
            variant="subtle"
            className="mt-1 h-8 sm:h-7"
            disabled={triggers.length >= AGENT_LIMITS.triggers}
          >
            <Plus size={14} />{" "}
            {triggers.length >= AGENT_LIMITS.triggers
              ? `Up to ${AGENT_LIMITS.triggers} triggers`
              : "Add a trigger"}
          </Button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[300px]">
          {TRIGGER_TYPES.map((tt) => (
            <MenuItem
              key={tt.type}
              description={tt.hint}
              disabled={tt.type === "webhook" && triggers.some((t) => t.type === "webhook")}
              onSelect={() => {
                const next = makeTrigger(tt.type);
                onChange([...triggers, next]);
                setOpen(next.id);
              }}
            >
              {tt.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}
