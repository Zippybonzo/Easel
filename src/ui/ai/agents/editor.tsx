"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { useIsCompact } from "@/lib/use-media-query";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  Activity,
  Archive,
  ArrowLeft,
  AtSign,
  ChevronDown,
  Copy,
  Gauge,
  Lock,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Plug,
  Plus,
  Settings2,
  Users,
  X,
} from "@/ui/icons";
import { Input, Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentAvatarPicker, defaultAgentIcon } from "../agent-avatar";
import { HubToggle, PropertyList, PropertyRow } from "../hub/kit";
import { AiHubScreen } from "../hub/screen";
import { ModelPicker } from "../model-picker";
import { AgentActivity } from "./activity";
import { AgentIcon } from "./agent-icon";
import { AgentPageCard } from "./agent-page-card";
import {
  AGENT_TOOLSETS,
  type AgentDTO,
  type AgentDraftState,
  type ConnectionDTO,
  type DraftProblem,
  TOOLSET_INFO,
  browserTimezone,
  triggerSummary,
  validateAgentDraft,
} from "./lib";
import { CheckRows, PagePicker, Pill, useTeamspaces } from "./pickers";
import { TestChat } from "./test-chat";
import { TriggersEditor } from "./triggers";

const toDraft = (a: AgentDTO): AgentDraftState => ({
  name: a.name,
  description: a.description,
  icon: a.icon,
  instructions: a.instructions,
  model: a.model,
  config: a.config,
  triggers: a.triggers,
  visibility: a.visibility,
  enabled: a.enabled,
});

/** What is wrong with a part of the form, said under it once Save has been tried. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="ai-rise mt-2 text-[13px] leading-[19px] text-[var(--danger-text)]">
      {children}
    </p>
  );
}

function Row({
  label,
  hint,
  control,
  id,
}: { label: string; hint?: string; control: ReactNode; id: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <div className="min-w-0">
        <div id={id} className="text-[14px] font-medium leading-[20px]">
          {label}
        </div>
        {hint ? (
          <div className="text-[12px] leading-[17px] text-[var(--text-secondary)]">{hint}</div>
        ) : null}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function NumberField({
  value,
  onChange,
  min,
  max,
  label,
  width = 72,
}: {
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  label: string;
  width?: number;
}) {
  return (
    <Input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={label}
      style={{ width }}
      value={Number.isFinite(value) ? value : ""}
      onChange={(e) =>
        onChange(Math.min(max, Math.max(min, Math.trunc(Number(e.target.value) || 0))))
      }
    />
  );
}

export function AgentEditor({
  agent,
  initial,
}: { agent: AgentDTO | null; initial?: AgentDraftState }) {
  const ai = useAi();
  const router = useRouter();
  const confirm = useConfirm();
  const { toast } = useToast();
  const { workspace, user } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai/agents");
  const teamspaces = useTeamspaces();

  const [seed] = useState(() => Math.random().toString(36).slice(2, 10));
  const start = useMemo(() => {
    const base = agent ? toDraft(agent) : (initial as AgentDraftState);
    // Every agent has a face from the first moment; it is saved with the agent.
    return base.icon ? base : { ...base, icon: defaultAgentIcon(agent?.id ?? seed) };
  }, [agent, initial, seed]);
  const [draft, setDraft] = useState<AgentDraftState>(start);
  const [baseline, setBaseline] = useState(() => JSON.stringify(start));
  const [hasWebhook, setHasWebhook] = useState(agent?.hasWebhook ?? false);
  const [id, setId] = useState<string | null>(agent?.id ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The test chat: a side peek on wide screens, a sheet on narrow ones. One instance of it, so
  // what has been tried survives closing and opening.
  const compact = useIsCompact();
  const [peekOpen, setPeekOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  // Sections that had a problem when Save was tried: opened for the person once, then theirs.
  const [openFix, setOpenFix] = useState<string[]>([]);
  const [muted, setMuted] = useState(agent?.muted ?? false);
  const [connections, setConnections] = useState<ConnectionDTO[] | null>(null);
  const [agents, setAgents] = useState<AgentDTO[] | null>(null);
  const [pageTitles, setPageTitles] = useState<Record<string, string>>({});

  const canEdit = agent ? agent.canEdit : ai.canBuild;
  const dirty = JSON.stringify(draft) !== baseline;
  // Found as the form changes; shown under the parts it is about once Save has been tried, and
  // taken away the moment the part is put right.
  const problems = useMemo(() => validateAgentDraft(draft), [draft]);
  const [tried, setTried] = useState(false);
  const problemAt = (section: DraftProblem["section"]) =>
    tried ? problems.find((p) => p.section === section)?.message : undefined;
  const patch = useCallback((p: Partial<AgentDraftState>) => setDraft((d) => ({ ...d, ...p })), []);
  const patchConfig = useCallback(
    (p: Partial<AgentDraftState["config"]>) =>
      setDraft((d) => ({ ...d, config: { ...d.config, ...p } })),
    [],
  );

  useEffect(() => {
    if (ai.can("connectors"))
      void apiGet<{ connections: ConnectionDTO[] }>("/api/ai/connections")
        .then((r) => setConnections(r.connections))
        .catch(() => setConnections([]));
    else setConnections([]);
    void apiGet<{ agents: AgentDTO[] }>("/api/ai/agents")
      .then((r) => setAgents(r.agents))
      .catch(() => setAgents([]));
  }, [ai.enabled]);

  useEffect(() => {
    const ids = draft.config.access.pageIds.filter((p) => !(p in pageTitles));
    for (const pid of ids)
      void apiGet<{ title: string }>(`/api/pages/${pid}?summary=1`)
        .then((p) => setPageTitles((t) => ({ ...t, [pid]: p.title || "Untitled" })))
        .catch(() => setPageTitles((t) => ({ ...t, [pid]: "A page you can’t open" })));
  }, [draft.config.access.pageIds]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useCallback(async () => {
    if (problems.length) {
      // Say where, under each part of the form, and take the person to the first one.
      setTried(true);
      setError(null);
      setOpenFix((f) => [...new Set([...f, ...problems.map((p) => p.section)])]);
      const first = problems[0] as DraftProblem;
      const target = document.getElementById(
        first.section === "name" ? "agent-name" : first.section,
      );
      target?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
      if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
      return;
    }
    setSaving(true);
    setError(null);
    const sent = JSON.stringify(draft);
    const body = {
      name: draft.name.trim(),
      description: draft.description,
      icon: draft.icon,
      instructions: draft.instructions,
      model: draft.model,
      // Empty starters are what “Add a starter” leaves behind; the server would refuse them.
      config: {
        ...draft.config,
        starters: draft.config.starters.map((s) => s.trim()).filter(Boolean),
      },
      // An empty time zone means “mine”, which is what the field shows as its placeholder.
      triggers: draft.triggers.map((t) =>
        (t.type === "schedule" && t.every !== "hour") ||
        (t.type === "watch" && t.cadence === "daily")
          ? { ...t, timezone: t.timezone?.trim() || browserTimezone() }
          : t,
      ),
      visibility: draft.visibility,
      enabled: draft.enabled,
    };
    try {
      if (id) {
        const res = await apiPatch<{ agent: AgentDTO }>(`/api/ai/agents/${id}`, body);
        const next = toDraft(res.agent);
        // Anything typed while this was saving stays; only an untouched form takes the server's copy.
        setDraft((now) => (JSON.stringify(now) === sent ? next : now));
        setBaseline(JSON.stringify(next));
        setHasWebhook(res.agent.hasWebhook);
        toast("Saved");
      } else {
        const res = await apiPost<{ agent: AgentDTO }>("/api/ai/agents", body);
        setBaseline(JSON.stringify(draft));
        setId(res.agent.id);
        toast("Agent created");
        router.replace(`${base}/${res.agent.id}`);
      }
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "Couldn’t save. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [draft, id, base, router, toast, problems]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && canEdit) void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, canEdit, save]);

  const sheetShown = compact && sheetOpen;
  useEffect(() => {
    if (!sheetShown) return;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSheetOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetShown]);

  const leave = async (e: React.MouseEvent) => {
    if (!dirty) return;
    e.preventDefault();
    if (
      await confirm({
        title: "Leave without saving?",
        description: "Your changes to this agent will be lost.",
        confirmLabel: "Leave",
        destructive: true,
      })
    ) {
      setBaseline(JSON.stringify(draft));
      router.push(base);
    }
  };

  const toggleToolset = (t: (typeof AGENT_TOOLSETS)[number], on: boolean) => {
    const set = new Set(draft.config.toolsets);
    on ? set.add(t) : set.delete(t);
    patchConfig({ toolsets: AGENT_TOOLSETS.filter((x) => set.has(x)) });
  };
  const toolsetAvailable = (t: (typeof AGENT_TOOLSETS)[number]) => {
    const p = ai.permissions;
    if (t === "write_pages") return p.createPages || p.editPages;
    if (t === "write_databases") return p.editDatabases;
    if (t === "web") return p.webSearch;
    if (t === "images") return ai.can("images");
    return true;
  };

  const messagingOn = draft.config.toolsets.includes("messages");
  const limitRows = (
    <div>
      <Row
        id="steps-l"
        label="Steps per run"
        hint="Most model round trips in one run."
        control={
          <NumberField
            label="Steps per run"
            min={1}
            max={100}
            value={draft.config.maxSteps}
            onChange={(n) => patchConfig({ maxSteps: Math.max(1, n) })}
          />
        }
      />
      <Row
        id="cap-l"
        label="Runs per day on its own"
        hint="Schedule, event and webhook runs combined."
        control={
          <NumberField
            label="Runs per day"
            min={1}
            max={200}
            value={draft.config.dailyRunCap ?? 24}
            onChange={(n) => patchConfig({ dailyRunCap: Math.max(1, n) })}
          />
        }
      />
      {messagingOn ? (
        <>
          <Row
            id="lim-m"
            label="Runs from messages per day"
            hint="Other agents can wake it this many times."
            control={
              <NumberField
                label="Runs from messages per day"
                min={0}
                max={200}
                value={draft.config.messageLimits?.runsFromMessages ?? 20}
                onChange={(n) =>
                  patchConfig({
                    messageLimits: { ...draft.config.messageLimits, runsFromMessages: n },
                  })
                }
              />
            }
          />
          <Row
            id="lim-p"
            label="Messages to people per day"
            control={
              <NumberField
                label="Messages to people per day"
                min={0}
                max={100}
                value={draft.config.messageLimits?.messagesToPeople ?? 10}
                onChange={(n) =>
                  patchConfig({
                    messageLimits: { ...draft.config.messageLimits, messagesToPeople: n },
                  })
                }
              />
            }
          />
          <Row
            id="lim-pp"
            label="To the same person per day"
            control={
              <NumberField
                label="Messages to the same person per day"
                min={0}
                max={50}
                value={draft.config.messageLimits?.messagesPerPerson ?? 3}
                onChange={(n) =>
                  patchConfig({
                    messageLimits: { ...draft.config.messageLimits, messagesPerPerson: n },
                  })
                }
              />
            }
          />
          <Row
            id="lim-c"
            label="Check-ins per day"
            control={
              <NumberField
                label="Check-ins per day"
                min={0}
                max={48}
                value={draft.config.messageLimits?.checkIns ?? 24}
                onChange={(n) =>
                  patchConfig({ messageLimits: { ...draft.config.messageLimits, checkIns: n } })
                }
              />
            }
          />
        </>
      ) : null}
    </div>
  );

  const otherAgents = (agents ?? []).filter(
    (a) => a.id !== id && !a.archived && a.config.origin !== "watch",
  );
  const usableConnections = connections ?? [];
  const access = draft.config.access;
  const selectedTeamspaces = access.teamspaceIds;
  const messaging = draft.config.toolsets.includes("messages");

  // What each folded section says about itself, so closing it loses nothing.
  const available = AGENT_TOOLSETS.filter(toolsetAvailable);
  const toolsOn = available.filter((t) => draft.config.toolsets.includes(t));
  const lowerFirst = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;
  const triggersHint = draft.triggers.length
    ? `${draft.triggers.length} ${draft.triggers.length === 1 ? "trigger" : "triggers"} · ${lowerFirst(
        triggerSummary(draft.triggers[0] as AgentDraftState["triggers"][number]),
      )}`
    : "Runs when someone asks";
  const toolsHint = toolsOn.length
    ? `${toolsOn.length} on · ${toolsOn.map((t) => lowerFirst(TOOLSET_INFO[t].label)).join(", ")}`
    : "Nothing switched on";
  const accessHint =
    access.scope === "creator"
      ? "Everything the person running it can reach"
      : `${access.pageIds.length} ${access.pageIds.length === 1 ? "page" : "pages"} · ${
          access.teamspaceIds.length
        } ${access.teamspaceIds.length === 1 ? "teamspace" : "teamspaces"}`;
  const countHint = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : "None";
  const dailyRuns = draft.config.dailyRunCap ?? 24;
  const limitsSummary = `${dailyRuns} runs a day · ${draft.config.maxSteps} steps a run`;
  const lastRanHint = agent?.lastRun
    ? `Last ran ${relativeTime(agent.lastRun.startedAt)}`
    : "Hasn’t run yet";

  const fold = (
    sectionId: DraftProblem["section"] | `s-${string}`,
    title: string,
    hint: ReactNode,
    children: ReactNode,
    opts: { open?: boolean } = {},
  ) => {
    const problem = problemAt(sectionId as DraftProblem["section"]);
    const forced = openFix.includes(sectionId);
    return (
      <div id={sectionId} className="mt-3 scroll-mt-16">
        <HubToggle
          key={forced ? "fixing" : "folded"}
          title={title}
          hint={problem ? <span className="text-[var(--danger-text)]">{problem}</span> : hint}
          defaultOpen={forced || !!opts.open}
        >
          {children}
          {problem ? <Problem>{problem}</Problem> : null}
        </HubToggle>
      </div>
    );
  };

  const quietSelect = "h-8 text-[14px]";

  const avatar = (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={!canEdit}
          aria-label="Choose an avatar"
          className="easel-hover easel-press rounded-full outline-none hover:opacity-90 focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none"
        >
          <AgentIcon icon={draft.icon} seed={id ?? seed} size={64} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-3">
        <AgentAvatarPicker
          value={draft.icon ?? defaultAgentIcon(id ?? seed)}
          onChange={(icon) => patch({ icon })}
          seed={id ?? seed}
        />
      </PopoverContent>
    </Popover>
  );

  const settingsPane = (
    <div className="min-w-0">
      <div className="pt-6 sm:pt-10">
        {avatar}
        <input
          id="agent-name"
          aria-label="Name"
          aria-invalid={problemAt("name") ? true : undefined}
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          disabled={!canEdit}
          maxLength={80}
          placeholder="Name your agent"
          className="mt-4 w-full rounded-[6px] bg-transparent text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em] outline-none placeholder:text-[var(--text-quaternary)] disabled:opacity-100"
        />
        {/* One line of text that wraps on a narrow screen instead of running out of sight. */}
        <PageText
          aria-label="What it does"
          value={draft.description}
          onChange={(description) => patch({ description: description.replace(/\s*\n\s*/g, " ") })}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          disabled={!canEdit}
          maxLength={400}
          rows={1}
          minHeight={0}
          placeholder="One line on what it does for the team"
          className="mt-1 py-0.5 text-[16px] leading-[1.5] text-[var(--text-secondary)] focus:bg-transparent"
        />
        {problemAt("name") ? <Problem>{problemAt("name")}</Problem> : null}
      </div>

      <PropertyList className="mt-6">
        {agent && canEdit ? (
          <PropertyRow
            icon={<Activity size={14} />}
            label="Status"
            hint={
              draft.enabled
                ? "It runs when asked, on schedule, and when something it watches changes."
                : "Off: it won’t run, even when asked."
            }
          >
            <label className="flex h-8 items-center gap-2 px-1.5 text-[14px]">
              <Switch
                checked={draft.enabled}
                onCheckedChange={(v) => patch({ enabled: v })}
                aria-label="Agent is on"
              />
              {draft.enabled ? "On" : "Off"}
            </label>
          </PropertyRow>
        ) : null}
        <PropertyRow
          icon={<Settings2 size={14} />}
          label="Model"
          hint="Admins choose which models agents may use."
        >
          <ModelPicker
            variant="chip"
            models={ai.models.customAgents}
            value={draft.model}
            onChange={(m) => patch({ model: m })}
            defaultOption={{
              label: "Workspace default",
              hint: ai.modelName(ai.models.defaultCustomAgent),
            }}
            aria-label="Model"
            disabled={!canEdit}
            align="start"
            className="h-8 max-w-full px-2 text-[14px] text-[var(--text-primary)]"
          />
        </PropertyRow>
        <PropertyRow
          icon={<MessageSquare size={14} />}
          label="Conversations"
          hint={
            draft.config.conversation === "continuous"
              ? "One continuing conversation per person. Chats and background runs all add to it, so it remembers earlier ones."
              : "Each new chat is a conversation, and so is each time it is woken up: a schedule, a page or row change, a webhook, a message or a mention."
          }
        >
          <Select
            aria-label="Conversations"
            className={quietSelect}
            value={draft.config.conversation ?? "threads"}
            onValueChange={(v) => patchConfig({ conversation: v as "threads" | "continuous" })}
            disabled={!canEdit}
            options={[
              { value: "threads", label: "A thread for each" },
              { value: "continuous", label: "One continuing thread" },
            ]}
          />
        </PropertyRow>
        <PropertyRow
          icon={<AtSign size={14} />}
          label="When mentioned"
          hint="Anyone who can use it can @ it in a comment. A reply in the thread is visible to everyone who can open the page; a private reply goes to the person’s own conversation with it. “Decide each time” replies in the thread unless asked otherwise, or unless the answer uses pages other readers can’t open."
        >
          <Select
            aria-label="When someone mentions it in a comment"
            className={quietSelect}
            value={draft.config.mentionReply ?? "auto"}
            onValueChange={(v) =>
              patchConfig({ mentionReply: v as "thread" | "private" | "auto" | "off" })
            }
            disabled={!canEdit}
            options={[
              { value: "thread", label: "Reply in the thread" },
              { value: "private", label: "Reply privately" },
              { value: "auto", label: "Decide each time" },
              { value: "off", label: "Don’t respond" },
            ]}
          />
        </PropertyRow>
        <PropertyRow
          icon={<Users size={14} />}
          label="Who can use it"
          hint={
            draft.visibility === "workspace"
              ? "Everyone in the workspace can ask it."
              : "Only you can see and use it."
          }
        >
          <Select
            aria-label="Who can use it"
            className={quietSelect}
            value={draft.visibility}
            onValueChange={(v) => patch({ visibility: v as "workspace" | "private" })}
            disabled={!canEdit || (!!agent && agent.createdBy !== user.id)}
            options={[
              { value: "workspace", label: "The workspace" },
              { value: "private", label: "Only me" },
            ]}
          />
        </PropertyRow>
        <PropertyRow
          icon={<Lock size={14} />}
          label="Can see"
          hint="It runs as the person asking, or its creator when nobody is, and never sees more than they do."
        >
          <Select
            aria-label="What it can see"
            className={quietSelect}
            value={access.scope}
            onValueChange={(v) => {
              patchConfig({ access: { ...access, scope: v as "creator" | "selected" } });
              if (v === "selected")
                setOpenFix((f) => (f.includes("s-access") ? f : [...f, "s-access"]));
            }}
            disabled={!canEdit}
            options={[
              { value: "creator", label: "Everything the person running it can reach" },
              { value: "selected", label: "Only the pages and teamspaces I choose" },
            ]}
          />
        </PropertyRow>
        <PropertyRow icon={<Gauge size={14} />} label="Daily limits">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`Daily limits: ${limitsSummary}`}
                className="easel-hover flex h-8 min-w-0 items-center gap-1 rounded-[8px] px-2 text-left text-[14px] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                <span className="truncate">{limitsSummary}</span>
                <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(380px,calc(100vw-32px))] p-3">
              <p className="mb-1 text-[13px] text-[var(--text-secondary)]">
                Caps that keep an agent from spending more than you meant it to.
              </p>
              {limitRows}
            </PopoverContent>
          </Popover>
        </PropertyRow>
      </PropertyList>

      <div className="mt-8">
        <label
          htmlFor="agent-instructions"
          className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]"
        >
          Instructions
        </label>
        <PageText
          id="agent-instructions"
          value={draft.instructions}
          onChange={(v) => patch({ instructions: v })}
          disabled={!canEdit}
          maxLength={8000}
          aria-describedby="agent-instructions-hint"
          placeholder="Say what to do each time it runs, what to look at, what to produce and where it goes. For example: every Monday, read last week’s meeting notes and list the action items on a new page called “Actions”."
        />
        <p id="agent-instructions-hint" className="sr-only">
          Plain sentences work best.
        </p>
      </div>

      <div className="mt-8">
        {fold(
          "s-triggers",
          "Runs when",
          triggersHint,
          <TriggersEditor
            triggers={draft.triggers}
            onChange={(triggers) => {
              // A watcher is told what it has already flagged by its own conversation, so the
              // first watch an agent gets also gives it one continuing conversation.
              const firstWatch =
                triggers.some((t) => t.type === "watch") &&
                !draft.triggers.some((t) => t.type === "watch") &&
                !draft.config.conversation;
              if (firstWatch) patchConfig({ conversation: "continuous" });
              patch({ triggers });
            }}
            agentId={id}
            hasWebhook={hasWebhook}
            onWebhookChange={setHasWebhook}
          />,
          { open: !agent },
        )}

        {fold(
          "s-tools",
          "What it can do",
          toolsHint,
          <>
            <p className="mb-1 px-2 text-[13px] text-[var(--text-secondary)]">
              Switch on only what this work needs. Anything it does is limited to what the person it
              runs as could do themselves.
            </p>
            <ul className="flex flex-col">
              {available.map((t) => (
                <li
                  key={t}
                  className="easel-hover flex min-h-10 items-center justify-between gap-4 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                >
                  <div className="min-w-0">
                    <div id={`ts-${t}`} className="text-[14px] font-medium leading-[1.4]">
                      {TOOLSET_INFO[t].label}
                    </div>
                    <div className="text-[12px] leading-[1.4] text-[var(--text-secondary)]">
                      {TOOLSET_INFO[t].hint}
                    </div>
                  </div>
                  <Switch
                    checked={draft.config.toolsets.includes(t)}
                    onCheckedChange={(on) => toggleToolset(t, on)}
                    disabled={!canEdit}
                    aria-labelledby={`ts-${t}`}
                  />
                </li>
              ))}
            </ul>
            {messaging ? (
              <div className="mt-3 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-1.5">
                <Row
                  id="may-msg"
                  label="May message"
                  hint="Which people it can start a conversation with. “Involved” means whoever made a change it was told about, a row’s assignees and the page’s creator, if they can open the page."
                  control={
                    <Select
                      aria-labelledby="may-msg"
                      value={draft.config.mayMessage ?? "creator"}
                      onValueChange={(v) =>
                        patchConfig({
                          mayMessage: v as "creator" | "talked" | "anyone" | "involved",
                        })
                      }
                      className="h-8 w-[210px] shadow-[inset_0_0_0_1px_var(--border)]"
                      disabled={!canEdit}
                      options={[
                        { value: "creator", label: "Only its creator" },
                        { value: "talked", label: "People who have talked to it" },
                        { value: "involved", label: "People involved in a change it watches" },
                        { value: "anyone", label: "Anyone in the workspace" },
                      ]}
                    />
                  }
                />
                <p className="pb-1.5 text-[12px] leading-[1.45] text-[var(--text-secondary)]">
                  People can mute an agent at any time. Messages between agents stop after four
                  steps in a chain.
                </p>
              </div>
            ) : null}
          </>,
          { open: !agent },
        )}

        {fold(
          "s-access",
          "Access",
          accessHint,
          access.scope === "selected" ? (
            <div className="space-y-3 px-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {access.teamspaceIds.map((tid) => (
                  <Pill
                    key={tid}
                    label="Remove teamspace"
                    onRemove={() =>
                      patchConfig({
                        access: {
                          ...access,
                          teamspaceIds: access.teamspaceIds.filter((x) => x !== tid),
                        },
                      })
                    }
                  >
                    {teamspaces?.find((t) => t.id === tid)?.name ?? "Teamspace"}
                  </Pill>
                ))}
                <Menu>
                  <MenuTrigger asChild>
                    <Button size="sm" variant="subtle" className="h-8 sm:h-7">
                      <Plus size={14} /> Teamspace
                    </Button>
                  </MenuTrigger>
                  <MenuContent align="start">
                    {(teamspaces ?? [])
                      .filter((t) => !selectedTeamspaces.includes(t.id))
                      .map((t) => (
                        <MenuItem
                          key={t.id}
                          onSelect={() =>
                            patchConfig({
                              access: { ...access, teamspaceIds: [...access.teamspaceIds, t.id] },
                            })
                          }
                        >
                          {t.name}
                        </MenuItem>
                      ))}
                    {(teamspaces ?? []).every((t) => selectedTeamspaces.includes(t.id)) ? (
                      <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
                        No more teamspaces.
                      </div>
                    ) : null}
                  </MenuContent>
                </Menu>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {access.pageIds.map((pid) => (
                  <Pill
                    key={pid}
                    label="Remove page"
                    onRemove={() =>
                      patchConfig({
                        access: { ...access, pageIds: access.pageIds.filter((x) => x !== pid) },
                      })
                    }
                  >
                    {pageTitles[pid] ?? "…"}
                  </Pill>
                ))}
                <PagePicker
                  label="Page"
                  exclude={access.pageIds}
                  onPick={(p) => {
                    setPageTitles((t) => ({ ...t, [p.id]: p.title }));
                    patchConfig({ access: { ...access, pageIds: [...access.pageIds, p.id] } });
                  }}
                />
              </div>
              <p className="text-[12px] text-[var(--text-tertiary)]">
                Pages include everything inside them.
              </p>
            </div>
          ) : (
            <p className="px-2 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
              It can see everything the person running it can reach, and no more. To narrow it,
              change “Can see” above.
            </p>
          ),
        )}

        {fold(
          "s-agents",
          "Agents it can call",
          countHint(draft.config.subAgentIds.length, "agent", "agents"),
          <>
            <p className="mb-1 px-2 text-[13px] text-[var(--text-secondary)]">
              It can hand a task to these agents and use what they answer. Each keeps its own
              instructions, access and model.
            </p>
            <CheckRows
              items={otherAgents}
              selected={draft.config.subAgentIds}
              onToggle={(aid, on) =>
                patchConfig({
                  subAgentIds: on
                    ? [...draft.config.subAgentIds, aid]
                    : draft.config.subAgentIds.filter((x) => x !== aid),
                })
              }
              empty="There are no other agents yet."
              render={(a) => (
                <span className="flex items-center gap-2">
                  <AgentIcon icon={a.icon} size={22} seed={a.id} />
                  <span className="min-w-0">
                    <span className="block truncate text-[14px]">{a.name}</span>
                    {a.description ? (
                      <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                        {a.description}
                      </span>
                    ) : null}
                  </span>
                </span>
              )}
            />
          </>,
        )}

        {fold(
          "s-connections",
          "Connected tools",
          countHint(draft.config.connectionIds.length, "tool", "tools"),
          connections === null ? (
            <p className="px-2 text-[13px] text-[var(--text-tertiary)]">Loading…</p>
          ) : (
            <>
              <p className="mb-1 px-2 text-[13px] text-[var(--text-secondary)]">
                Outside tools it may use, like GitHub or Linear.
              </p>
              <CheckRows
                items={usableConnections}
                selected={draft.config.connectionIds}
                onToggle={(cid, on) =>
                  patchConfig({
                    connectionIds: on
                      ? [...draft.config.connectionIds, cid]
                      : draft.config.connectionIds.filter((x) => x !== cid),
                  })
                }
                empty={
                  ai.can("connectors")
                    ? "No tools are connected yet."
                    : "Connected tools are turned off in this workspace."
                }
                render={(c) => (
                  <span className="flex items-center gap-2">
                    <Plug size={14} className="text-[var(--text-tertiary)]" />
                    <span className="truncate text-[14px]">{c.name}</span>
                    <span className="text-[12px] text-[var(--text-tertiary)]">
                      {c.tools.filter((t) => t.enabled).length} tools
                      {c.scope === "personal" ? " · just you" : ""}
                    </span>
                  </span>
                )}
              />
              {ai.can("connectors") ? (
                <Link
                  href={`${workspacePath(workspace.slug, "ai/connections")}/new`}
                  className="mt-1 inline-flex h-8 items-center rounded-[8px] px-2 text-[13px] text-[var(--accent-text)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                >
                  Connect another tool
                </Link>
              ) : null}
            </>
          ),
        )}

        {fold(
          "s-starters",
          "Conversation starters",
          countHint(draft.config.starters.filter((s) => s.trim()).length, "starter", "starters"),
          <div className="space-y-1.5 px-2">
            <p className="text-[13px] text-[var(--text-secondary)]">
              Shown as buttons where the agent is embedded in a page.
            </p>
            {draft.config.starters.map((s, i) => (
              <div key={`${i}`} className="flex items-center gap-1.5">
                <Input
                  value={s}
                  maxLength={200}
                  aria-label={`Starter ${i + 1}`}
                  onChange={(e) =>
                    patchConfig({
                      starters: draft.config.starters.map((x, j) => (j === i ? e.target.value : x)),
                    })
                  }
                  disabled={!canEdit}
                />
                <button
                  type="button"
                  aria-label={`Remove starter ${i + 1}`}
                  className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                  onClick={() =>
                    patchConfig({ starters: draft.config.starters.filter((_, j) => j !== i) })
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            {draft.config.starters.length < 6 && canEdit ? (
              <Button
                size="sm"
                variant="subtle"
                className="-ml-2 h-8 sm:h-7"
                onClick={() => patchConfig({ starters: [...draft.config.starters, ""] })}
              >
                <Plus size={14} /> Add a starter
              </Button>
            ) : null}
          </div>,
        )}

        {id ? (
          <div id="s-activity" className="mt-3 scroll-mt-16">
            <HubToggle title="Activity" hint={lastRanHint} defaultOpen={false}>
              <AgentActivity agentId={id} canSeeSpend={canEdit} />
            </HubToggle>
          </div>
        ) : null}
      </div>

      {id ? <AgentPageCard agentId={id} name={draft.name} icon={draft.icon} /> : null}
    </div>
  );

  const sheet = compact && sheetOpen;
  const testPanel = (
    <aside
      ref={panelRef}
      aria-label="Try it"
      role={sheet ? "dialog" : undefined}
      aria-modal={sheet ? true : undefined}
      tabIndex={sheet ? -1 : undefined}
      className={cn(
        "min-h-0 outline-none",
        sheet
          ? "ai-rise fixed inset-x-0 bottom-0 z-50 h-[85dvh] rounded-t-[16px] bg-[var(--bg-primary)] pb-[var(--safe-bottom)] shadow-[var(--shadow-popover)]"
          : peekOpen
            ? "hidden lg:sticky lg:top-12 lg:block lg:h-[calc(100dvh-7rem)] lg:self-start lg:shadow-[inset_1px_0_0_var(--border)]"
            : "hidden",
      )}
    >
      <TestChat
        agentId={id}
        draft={draft}
        canTest={canEdit && ai.can("customAgents")}
        reason={
          ai.enabled
            ? "You can try an agent only if you can change it."
            : "AI is paused for this workspace right now."
        }
        onClose={() => (compact ? setSheetOpen(false) : setPeekOpen(false))}
      />
    </aside>
  );

  const tryOpen = compact ? sheetOpen : peekOpen;

  return (
    <AiHubScreen width="wide" nav={false} className="!pb-24">
      <div className="sticky top-0 z-20 -mx-4 flex h-11 items-center gap-x-2 bg-[var(--bg-primary)] px-4 sm:-mx-8 sm:px-8 lg:-mx-12 lg:px-12">
        <Link
          href={base}
          onClick={leave}
          className="easel-hover -ml-2 flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <ArrowLeft size={15} /> Agents
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="hidden min-w-0 truncate text-[13px] text-[var(--text-secondary)] sm:inline">
            {draft.name || "New agent"}
          </span>
          <span aria-live="polite" className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
            {saving ? "Saving…" : dirty ? "Unsaved changes" : id ? "Saved" : ""}
          </span>
        </div>
        <Button
          variant="subtle"
          aria-expanded={tryOpen}
          aria-label={tryOpen ? "Hide test chat" : "Try it"}
          onClick={() => (compact ? setSheetOpen((o) => !o) : setPeekOpen((o) => !o))}
          className={cn(tryOpen && !compact && "bg-[var(--bg-hover)]")}
        >
          <PanelRight size={15} />
          <span className="hidden sm:inline">Try it</span>
        </Button>
        {canEdit ? (
          <Button
            variant="primary"
            onClick={() => void save()}
            loading={saving}
            disabled={!dirty && !!id}
          >
            {id ? "Save" : "Create agent"}
          </Button>
        ) : null}
        {id ? (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label="More"
                className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
              >
                <MoreHorizontal size={16} />
              </button>
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem
                onSelect={async () => {
                  try {
                    if (muted) await apiDelete(`/api/ai/agents/${id}/mute`);
                    else await apiPost(`/api/ai/agents/${id}/mute`);
                    setMuted(!muted);
                    toast(muted ? "Unmuted" : "Muted. It won’t message you first.");
                  } catch {
                    toast("Couldn’t change that.", { tone: "error" });
                  }
                }}
              >
                {muted ? "Unmute for me" : "Mute for me"}
              </MenuItem>
              {canEdit ? (
                <>
                  <MenuItem
                    icon={<Copy size={15} />}
                    onSelect={async () => {
                      try {
                        const res = await apiPost<{ agent: AgentDTO }>(
                          `/api/ai/agents/${id}/duplicate`,
                        );
                        router.push(`${base}/${res.agent.id}`);
                      } catch (e) {
                        toast(e instanceof ApiError ? e.message : "Couldn’t make a copy.", {
                          tone: "error",
                        });
                      }
                    }}
                  >
                    Duplicate
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    destructive
                    icon={<Archive size={15} />}
                    onSelect={async () => {
                      if (
                        !(await confirm({
                          title: `Archive “${draft.name}”?`,
                          description: "It stops running and leaves the list. Past runs are kept.",
                          confirmLabel: "Archive",
                        }))
                      )
                        return;
                      try {
                        await apiDelete(`/api/ai/agents/${id}`);
                      } catch (e) {
                        toast(e instanceof ApiError ? e.message : "Couldn’t archive it.", {
                          tone: "error",
                        });
                        return;
                      }
                      setBaseline(JSON.stringify(draft));
                      router.push(base);
                    }}
                  >
                    Archive
                  </MenuItem>
                </>
              ) : null}
            </MenuContent>
          </Menu>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="ai-rise mt-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[13px] text-[var(--danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {agent && !canEdit ? (
        <p className="mt-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
          Only {agent.creator?.name ?? "its creator"} or a workspace admin can change this agent.
          You can try it and see its runs.
        </p>
      ) : null}

      {sheet ? (
        <div
          aria-hidden
          className="fixed inset-0 z-40 bg-[var(--bg-overlay)]"
          onClick={() => setSheetOpen(false)}
        />
      ) : null}
      <div className={cn("grid gap-x-8", peekOpen && "lg:grid-cols-[minmax(0,1fr)_360px]")}>
        <div className="mx-auto w-full min-w-0 max-w-[720px]">{settingsPane}</div>
        {testPanel}
      </div>
    </AiHubScreen>
  );
}

/**
 * The instructions, written on the page itself: no box, the page's text size, growing with what
 * is written so a long brief never hides behind a scrollbar. A faint wash shows while it has focus.
 */
function PageText({
  value,
  onChange,
  className,
  minHeight = 140,
  ...rest
}: { value: string; onChange: (v: string) => void; minHeight?: number } & Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [value, minHeight]);
  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "-mx-2 mt-1 block w-[calc(100%+1rem)] resize-none overflow-hidden rounded-[8px] bg-transparent px-2 py-1.5 text-[16px] leading-[1.65] text-[var(--text-primary)] outline-none transition-[background-color] duration-[var(--dur-fade)] placeholder:text-[var(--text-quaternary)] focus:bg-[var(--bg-secondary)] disabled:opacity-100",
        className,
      )}
      {...rest}
    />
  );
}
