"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Archive, ArrowLeft, Copy, MoreHorizontal, Plug, Plus, X } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentAvatarPicker, defaultAgentIcon } from "../agent-avatar";
import { ModelPicker } from "../model-picker";
import { AgentActivity } from "./activity";
import { AgentIcon } from "./agent-icon";
import { AgentPageCard } from "./agent-page-card";
import {
  AGENT_LIMITS,
  AGENT_TOOLSETS,
  type AgentDTO,
  type AgentDraftState,
  type ConnectionDTO,
  TOOLSET_INFO,
  browserTimezone,
  formatUsd,
  isTimeZone,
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

function Section({
  id,
  title,
  hint,
  children,
}: { id: string; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="border-t border-[var(--border)] py-6 first:border-t-0 first:pt-0"
    >
      <h2 id={id} className="text-[15px] font-semibold leading-[22px]">
        {title}
      </h2>
      {hint ? (
        <p className="mb-3 mt-0.5 max-w-[56ch] text-[13px] leading-[19px] text-[var(--text-secondary)]">
          {hint}
        </p>
      ) : (
        <div className="h-3" />
      )}
      {children}
    </section>
  );
}

function Row({
  label,
  hint,
  control,
  id,
}: { label: string; hint?: string; control: ReactNode; id: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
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

/** Instructions area that grows with what is written, so a long brief never hides behind a scrollbar. */
function GrowingTextarea({
  value,
  onChange,
  ...rest
}: { value: string; onChange: (v: string) => void } & Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(520, Math.max(220, el.scrollHeight + 2))}px`;
  }, [value]);
  return <Textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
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
  const [tab, setTab] = useState<"settings" | "activity">("settings");
  const [pane, setPane] = useState<"settings" | "test">("settings");
  const [muted, setMuted] = useState(agent?.muted ?? false);
  const [connections, setConnections] = useState<ConnectionDTO[] | null>(null);
  const [agents, setAgents] = useState<AgentDTO[] | null>(null);
  const [pageTitles, setPageTitles] = useState<Record<string, string>>({});

  const canEdit = agent ? agent.canEdit : ai.canBuild;
  const dirty = JSON.stringify(draft) !== baseline;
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
    if (!draft.name.trim()) {
      setError("Give the agent a name first.");
      return;
    }
    if (
      draft.config.access.scope === "selected" &&
      !draft.config.access.pageIds.length &&
      !draft.config.access.teamspaceIds.length
    ) {
      setError("Choose at least one page or teamspace, or let it use everything it can reach.");
      return;
    }
    if (draft.triggers.some((t) => "databaseId" in t && !t.databaseId)) {
      setError("Choose a database for the trigger that watches rows, or remove it.");
      return;
    }
    if (
      draft.triggers.some(
        (t) =>
          t.type === "watch" &&
          !t.targets.pageIds.length &&
          !t.targets.databaseIds.length &&
          !t.targets.teamspaceIds.length,
      )
    ) {
      setError(
        "Choose a page, database or teamspace for the trigger that watches for changes, or remove it.",
      );
      return;
    }
    const badZone = draft.triggers.find(
      (t) =>
        (t.type === "schedule" || t.type === "watch") &&
        t.timezone?.trim() &&
        !isTimeZone(t.timezone.trim()),
    );
    if (badZone) {
      setError("One of the schedules has a time zone we don’t recognise. Pick one from the list.");
      return;
    }
    if (draft.triggers.length > AGENT_LIMITS.triggers) {
      setError(`An agent can have up to ${AGENT_LIMITS.triggers} triggers.`);
      return;
    }
    if (draft.config.subAgentIds.length > AGENT_LIMITS.subAgents) {
      setError(`An agent can call up to ${AGENT_LIMITS.subAgents} other agents.`);
      return;
    }
    if (draft.config.connectionIds.length > AGENT_LIMITS.connections) {
      setError(`An agent can use up to ${AGENT_LIMITS.connections} connected tools.`);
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
  }, [draft, id, base, router, toast]);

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

  const otherAgents = (agents ?? []).filter(
    (a) => a.id !== id && !a.archived && a.config.origin !== "watch",
  );
  const usableConnections = connections ?? [];
  const access = draft.config.access;
  const selectedTeamspaces = access.teamspaceIds;
  const messaging = draft.config.toolsets.includes("messages");

  const settingsPane = (
    <div className={cn("min-w-0", pane !== "settings" && "hidden lg:block")}>
      <div className="mb-6 flex items-start gap-3">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={!canEdit}
              aria-label="Choose an avatar"
              className="easel-hover rounded-full outline-none hover:opacity-90 focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none"
            >
              <AgentIcon icon={draft.icon} seed={id ?? seed} size={56} />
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
        <div className="min-w-0 flex-1">
          <input
            aria-label="Name"
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
            disabled={!canEdit}
            maxLength={80}
            placeholder="Name your agent"
            className="w-full bg-transparent text-[24px] font-bold leading-[1.25] tracking-[-0.01em] outline-none placeholder:text-[var(--text-quaternary)]"
          />
          <input
            aria-label="What it does"
            value={draft.description}
            onChange={(e) => patch({ description: e.target.value })}
            disabled={!canEdit}
            maxLength={400}
            placeholder="One line on what it does for the team"
            className="mt-0.5 w-full bg-transparent text-[14px] text-[var(--text-secondary)] outline-none placeholder:text-[var(--text-quaternary)]"
          />
        </div>
      </div>

      <Section
        id="s-instructions"
        title="Instructions"
        hint="Say what to do each time it runs, what to look at, what to produce and where it goes. Plain sentences work best."
      >
        <GrowingTextarea
          aria-labelledby="s-instructions"
          value={draft.instructions}
          onChange={(v) => patch({ instructions: v })}
          disabled={!canEdit}
          maxLength={8000}
          placeholder="Every Monday, read last week’s meeting notes and list the action items on a new page called “Actions”…"
          className="min-h-[220px] text-[15px] leading-[24px]"
        />
      </Section>

      {id ? <AgentPageCard agentId={id} name={draft.name} icon={draft.icon} /> : null}

      <Section
        id="s-triggers"
        title="Runs when"
        hint="Pick what starts it. It always runs as someone: the person asking, or its creator when nobody is."
      >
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
        />
      </Section>

      <Section
        id="s-tools"
        title="What it can do"
        hint="Switch on only what this work needs. Anything it does is limited to what the person it runs as could do themselves."
      >
        <ul className="divide-y divide-[var(--border)] rounded-[10px] border border-[var(--border)]">
          {AGENT_TOOLSETS.filter(toolsetAvailable).map((t) => (
            <li key={t} className="flex items-center justify-between gap-4 px-3 py-2.5">
              <div className="min-w-0">
                <div id={`ts-${t}`} className="text-[14px] font-medium leading-[20px]">
                  {TOOLSET_INFO[t].label}
                </div>
                <div className="text-[12px] leading-[17px] text-[var(--text-secondary)]">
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
          <div className="mt-3 rounded-[10px] bg-[var(--bg-hover)] px-3 py-1.5">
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
                  className="w-[210px]"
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
            <p className="pb-1.5 text-[12px] leading-[17px] text-[var(--text-secondary)]">
              People can mute an agent at any time. Messages between agents stop after four steps in
              a chain.
            </p>
          </div>
        ) : null}
      </Section>

      <Section
        id="s-connections"
        title="Connected tools"
        hint="Outside tools it may use, like GitHub or Linear."
      >
        {connections === null ? (
          <p className="text-[13px] text-[var(--text-tertiary)]">Loading…</p>
        ) : (
          <>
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
                className="mt-2 inline-block text-[13px] text-[var(--accent-text)] hover:underline"
              >
                Connect another tool
              </Link>
            ) : null}
          </>
        )}
      </Section>

      <Section
        id="s-agents"
        title="Other agents it can call"
        hint="It can hand a task to these agents and use what they answer. Each keeps its own instructions, access and model."
      >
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
      </Section>

      <Section
        id="s-access"
        title="What it can see"
        hint="It never sees more than the person it runs as. You can narrow it further."
      >
        <div role="radiogroup" aria-labelledby="s-access" className="space-y-1.5">
          {(
            [
              ["creator", "Everything the person running it can reach"],
              ["selected", "Only the pages and teamspaces I choose"],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className="easel-hover flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-[10px] border border-[var(--border)] px-3 text-[14px] has-[:checked]:border-[var(--accent)] has-[:focus-visible]:shadow-[var(--shadow-focus)]"
            >
              <input
                type="radio"
                name="scope"
                className="accent-[var(--accent)]"
                checked={access.scope === value}
                disabled={!canEdit}
                onChange={() => patchConfig({ access: { ...access, scope: value } })}
              />
              {label}
            </label>
          ))}
        </div>
        {access.scope === "selected" ? (
          <div className="mt-3 space-y-3">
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
                  <Button size="sm" variant="outline">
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
        ) : null}
      </Section>

      <Section id="s-model" title="Model">
        <Row
          id="model-l"
          label="Model"
          hint="Admins choose which models agents may use."
          control={
            <ModelPicker
              variant="field"
              models={ai.models.customAgents}
              value={draft.model}
              onChange={(m) => patch({ model: m })}
              defaultOption={{
                label: "Workspace default",
                hint: ai.modelName(ai.models.defaultCustomAgent),
              }}
              aria-label="Model"
              disabled={!canEdit}
              align="end"
            />
          }
        />
      </Section>

      <Section id="s-share" title="Sharing and starters">
        <Row
          id="vis-l"
          label="Who can use it"
          hint={
            draft.visibility === "workspace"
              ? "Everyone in the workspace can ask it."
              : "Only you can see and use it."
          }
          control={
            <Select
              aria-labelledby="vis-l"
              className="w-[170px]"
              value={draft.visibility}
              onValueChange={(v) => patch({ visibility: v as "workspace" | "private" })}
              disabled={!canEdit || (!!agent && agent.createdBy !== user.id)}
              options={[
                { value: "workspace", label: "The workspace" },
                { value: "private", label: "Only me" },
              ]}
            />
          }
        />
        <div className="mt-3">
          <div className="mb-1 text-[14px] font-medium">Conversation starters</div>
          <p className="mb-2 text-[12px] text-[var(--text-secondary)]">
            Shown as buttons where the agent is embedded in a page.
          </p>
          <div className="space-y-1.5">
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
                  aria-label="Remove starter"
                  className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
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
                variant="outline"
                onClick={() => patchConfig({ starters: [...draft.config.starters, ""] })}
              >
                <Plus size={14} /> Add a starter
              </Button>
            ) : null}
          </div>
        </div>
      </Section>

      <Section
        id="s-conversations"
        title="Conversations"
        hint="How its chats and the things that wake it are kept."
      >
        <Row
          id="conv-l"
          label="Conversations"
          hint={
            draft.config.conversation === "continuous"
              ? "One continuing conversation per person. Chats and background runs all add to it, so it remembers earlier ones."
              : "Each new chat is a conversation, and so is each time it is woken up: a schedule, a page or row change, a webhook, a message or a mention."
          }
          control={
            <Select
              aria-labelledby="conv-l"
              className="w-[190px]"
              value={draft.config.conversation ?? "threads"}
              onValueChange={(v) => patchConfig({ conversation: v as "threads" | "continuous" })}
              disabled={!canEdit}
              options={[
                { value: "threads", label: "A thread for each" },
                { value: "continuous", label: "One continuing thread" },
              ]}
            />
          }
        />
        <Row
          id="ment-l"
          label="When someone mentions it in a comment"
          hint="Anyone who can use it can @ it in a comment. It answers as the person who asked."
          control={
            <Select
              aria-labelledby="ment-l"
              className="w-[190px]"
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
          }
        />
        <p className="text-[12px] leading-[17px] text-[var(--text-secondary)]">
          A reply in the thread is visible to everyone who can open the page. A private reply goes
          to the person’s own conversation with it. “Decide each time” replies in the thread unless
          asked otherwise, or unless the answer uses pages other readers can’t open.
        </p>
      </Section>

      <Section
        id="s-limits"
        title="Limits"
        hint="Caps that keep an agent from spending more than you meant it to."
      >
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
        {messaging ? (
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
      </Section>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 pb-16 pt-4 sm:px-8">
      <div className="sticky top-0 z-20 -mx-4 mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border)] bg-[var(--bg-primary)] px-4 py-2.5 sm:-mx-8 sm:px-8">
        <Link
          href={base}
          onClick={leave}
          className="easel-hover flex h-8 items-center gap-1 rounded-[8px] pr-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <ArrowLeft size={15} /> Agents
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate text-[14px] font-medium">{draft.name || "New agent"}</span>
          <span aria-live="polite" className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
            {saving ? "Saving…" : dirty ? "Unsaved changes" : id ? "Saved" : ""}
          </span>
        </div>
        {agent && canEdit ? (
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            {draft.enabled ? "On" : "Off"}
            <Switch
              checked={draft.enabled}
              onCheckedChange={(v) => patch({ enabled: v })}
              aria-label="Agent is on"
            />
          </label>
        ) : null}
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
                className="easel-hover flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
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
          className="mb-4 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {agent && !canEdit ? (
        <p className="mb-4 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
          Only {agent.creator?.name ?? "its creator"} or a workspace admin can change this agent.
          You can try it and see its runs.
        </p>
      ) : null}

      {id ? (
        <div
          role="tablist"
          aria-label="Agent"
          className="mb-5 flex gap-1 border-b border-[var(--border)]"
        >
          {(["settings", "activity"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "easel-hover -mb-px h-8 rounded-t-[8px] px-2.5 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
                tab === t
                  ? "font-medium shadow-[inset_0_-2px_0_var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              {t === "settings" ? "Settings" : "Activity"}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "activity" && id ? (
        <AgentActivity agentId={id} canSeeSpend={canEdit} />
      ) : (
        <>
          <div
            className="mb-4 flex rounded-[10px] bg-[var(--bg-hover)] p-0.5 lg:hidden"
            role="group"
            aria-label="Show"
          >
            {(["settings", "test"] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={pane === p}
                onClick={() => setPane(p)}
                className={cn(
                  "h-8 flex-1 rounded-[8px] text-[14px]",
                  pane === p
                    ? "bg-[var(--bg-primary)] font-medium shadow-[var(--shadow-card)]"
                    : "text-[var(--text-secondary)]",
                )}
              >
                {p === "settings" ? "Settings" : "Test it"}
              </button>
            ))}
          </div>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
            {settingsPane}
            <aside
              className={cn(
                "lg:sticky lg:top-[72px] lg:h-[calc(100vh-110px)]",
                pane !== "test" && "hidden lg:block",
              )}
            >
              <div className="h-[calc(100vh-200px)] min-h-[420px] overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-primary)] lg:h-full">
                <TestChat
                  agentId={id}
                  draft={draft}
                  canTest={canEdit && ai.can("customAgents")}
                  reason={
                    ai.enabled
                      ? "You can try an agent only if you can change it."
                      : "AI is paused for this workspace right now."
                  }
                />
              </div>
            </aside>
          </div>
        </>
      )}
      <span hidden>{formatUsd(0)}</span>
    </div>
  );
}
