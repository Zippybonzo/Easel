"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { Archive, Clock, Copy, MoreHorizontal, Play, Plus, Users } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { WatchingList } from "../agent/hub-watching";
import { AiMark } from "../mark";
import { AgentIcon } from "./agent-icon";
import { type AgentDTO, STATUS_LABEL, browserTimezone, triggersSummary } from "./lib";
import { AGENT_TEMPLATES } from "./templates";

const dotClass = (status: string | undefined) =>
  status === "error"
    ? "bg-[var(--danger)]"
    : status === "budget"
      ? "bg-[var(--color-text-orange)]"
      : status === "running"
        ? "bg-[var(--ai)]"
        : "bg-[var(--color-text-green)]";

function AgentCard({
  agent,
  base,
  onChanged,
}: {
  agent: AgentDTO;
  base: string;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const confirm = useConfirm();
  const [enabled, setEnabled] = useState(agent.enabled);
  useEffect(() => setEnabled(agent.enabled), [agent.enabled]);
  const href = `${base}/${agent.id}`;

  const toggle = async (next: boolean) => {
    setEnabled(next);
    try {
      await apiPatch(`/api/ai/agents/${agent.id}`, { enabled: next });
      onChanged();
    } catch (e) {
      setEnabled(!next);
      toast(e instanceof ApiError ? e.message : "Couldn’t change that. Try again.", {
        tone: "error",
      });
    }
  };
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) toast(done);
      onChanged();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Something went wrong. Try again.", {
        tone: "error",
      });
    }
  };

  const last = agent.lastRun;
  const auto = agent.lastAuto;
  return (
    <article
      className="easel-hover group relative flex min-h-[148px] flex-col rounded-[12px] border border-[var(--border)] bg-[var(--bg-primary)] p-3.5 shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)]"
      style={{ opacity: enabled ? 1 : 0.72 }}
    >
      <div className="flex items-start gap-3">
        <AgentIcon icon={agent.icon} seed={agent.id} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold leading-[20px]">
            <Link
              href={href}
              className="outline-none after:absolute after:inset-0 after:rounded-[12px] focus-visible:after:shadow-[var(--shadow-focus)]"
            >
              {agent.name}
            </Link>
          </h3>
          <p className="mt-0.5 line-clamp-2 min-h-[34px] text-[13px] leading-[17px] text-[var(--text-secondary)]">
            {agent.description || "No description yet."}
          </p>
        </div>
        {agent.canEdit ? (
          <div className="relative z-10 -mr-1 flex items-center gap-1">
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`More for ${agent.name}`}
                  className="easel-hover flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                >
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem
                  icon={<Play size={15} />}
                  onSelect={() =>
                    act(
                      () =>
                        apiPost(`/api/ai/agents/${agent.id}/runs`, { timeZone: browserTimezone() }),
                      "Started a run",
                    )
                  }
                  disabled={!enabled}
                >
                  Run now
                </MenuItem>
                <MenuItem
                  icon={<Copy size={15} />}
                  onSelect={() =>
                    act(async () => {
                      const res = await apiPost<{ agent: AgentDTO }>(
                        `/api/ai/agents/${agent.id}/duplicate`,
                      );
                      router.push(`${base}/${res.agent.id}`);
                    })
                  }
                >
                  Duplicate
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  destructive
                  icon={<Archive size={15} />}
                  onSelect={async () => {
                    if (
                      await confirm({
                        title: `Archive “${agent.name}”?`,
                        description:
                          "It stops running and leaves this list. Its past runs are kept.",
                        confirmLabel: "Archive",
                      })
                    )
                      await act(() => apiDelete(`/api/ai/agents/${agent.id}`), "Archived");
                  }}
                >
                  Archive
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        ) : null}
      </div>

      <div className="mt-auto pt-3">
        <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
          <Clock size={13} className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate">{triggersSummary(agent.triggers)}</span>
        </div>
        <div className="mt-1.5 flex min-h-[24px] items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5 text-[12px] text-[var(--text-tertiary)]">
            {last ? (
              <span className="flex items-center gap-1.5 truncate">
                <span
                  aria-hidden
                  className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotClass(last.status))}
                />
                {STATUS_LABEL[last.status] ?? last.status} {relativeTime(last.startedAt)}
              </span>
            ) : (
              <span>Hasn’t run yet</span>
            )}
            {auto ? (
              <span className="truncate">Acted on its own {relativeTime(auto.at)}</span>
            ) : null}
            {agent.waitingOn?.length ? (
              <span className="flex items-center gap-1 truncate text-[var(--text-secondary)]">
                <Users size={12} /> Waiting on {agent.waitingOn.slice(0, 2).join(", ")}
                {agent.waitingOn.length > 2 ? ` and ${agent.waitingOn.length - 2} more` : ""}
              </span>
            ) : null}
          </div>
          {agent.canEdit ? (
            <span className="relative z-10 flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
              <Switch
                checked={enabled}
                onCheckedChange={toggle}
                aria-label={`${agent.name} is ${enabled ? "on" : "off"}`}
              />
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function AgentsGallery() {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai/agents");
  const [agents, setAgents] = useState<AgentDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ agents: AgentDTO[] }>("/api/ai/agents");
      setAgents(res.agents);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t load agents.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const canBuild = ai.canBuild;
  // Personal watchers (“keep an eye on this for me”) are listed under Watching, not here.
  const shared = agents?.filter((a) => a.config.origin !== "watch") ?? null;
  const templates = (
    <section aria-labelledby="templates" className="mt-10">
      <h2
        id="templates"
        className="mb-2 px-0.5 text-[12px] font-medium text-[var(--text-secondary)]"
      >
        Start from an idea
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {AGENT_TEMPLATES.map((t) => (
          <Link
            key={t.id}
            href={`${base}/new?template=${t.id}`}
            className="easel-hover flex items-start gap-3 rounded-[12px] border border-[var(--border)] p-3 outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            <AgentIcon icon={t.icon} size={32} seed={t.id} />
            <span className="min-w-0">
              <span className="block text-[14px] font-medium leading-[20px]">{t.name}</span>
              <span className="block text-[13px] leading-[18px] text-[var(--text-secondary)]">
                {t.blurb}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-[1.2] tracking-[-0.01em]">Custom agents</h1>
          <p className="mt-1 max-w-[60ch] text-[14px] leading-[20px] text-[var(--text-secondary)]">
            Agents your team shares. They run when asked, on a schedule, or when something happens
            in the workspace.
          </p>
        </div>
        {canBuild ? (
          <Button variant="primary" asChild>
            <Link href={`${base}/new`}>
              <Plus size={15} /> New agent
            </Link>
          </Button>
        ) : null}
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] px-3 py-3 text-[14px] text-[var(--text-secondary)]"
        >
          <span>{error}</span>
          <Button size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : shared === null ? (
        <div className="grid gap-3 sm:grid-cols-2" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[148px]" radius={12} />
          ))}
        </div>
      ) : shared.length === 0 ? (
        <>
          <EmptyState
            icon={<AiMark size={20} />}
            title="No custom agents yet"
            description="A custom agent is a teammate you describe in plain words. It can run on a schedule, react to new pages and rows, and answer questions where you embed it."
            action={
              canBuild ? (
                <Button variant="primary" asChild>
                  <Link href={`${base}/new`}>Describe your first agent</Link>
                </Button>
              ) : undefined
            }
            compact
          />
          {canBuild ? templates : null}
        </>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {shared.map((a) => (
              <AgentCard key={a.id} agent={a} base={base} onChanged={() => void load()} />
            ))}
          </div>
          {canBuild ? templates : null}
        </>
      )}
      <WatchingList />
    </>
  );
}
