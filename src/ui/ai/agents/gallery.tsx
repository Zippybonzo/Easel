"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Archive, Copy, MoreHorizontal, Play, Plus, Zap } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { WatchingList } from "../agent/hub-watching";
import { HubBadge, HubCard, HubEmpty, HubGallery, HubHeader, HubSection } from "../hub/kit";
import { AgentIcon } from "./agent-icon";
import { type AgentDTO, browserTimezone, triggersSummary } from "./lib";
import { AGENT_TEMPLATES } from "./templates";

/** The one chip an agent card carries, if any: the most pressing thing about it right now. */
function statusOf(
  agent: AgentDTO,
): { tone: "neutral" | "working" | "attention" | "off"; label: string } | null {
  if (!agent.enabled) return { tone: "off", label: "Off" };
  const status = agent.lastRun?.status;
  if (status === "running") return { tone: "working", label: "Running" };
  if (status === "error") return { tone: "attention", label: "Failed recently" };
  if (status === "budget") return { tone: "attention", label: "Paused" };
  if (agent.triggers.some((t) => t.type === "watch")) return { tone: "neutral", label: "Watching" };
  return null;
}

function lastRunLine(agent: AgentDTO): string {
  const last = agent.lastRun;
  if (!last) return "Hasn’t run yet";
  if (last.status === "running") return "Running now";
  const when = relativeTime(last.startedAt);
  return last.status === "error" ? `Failed ${when}` : `Last ran ${when}`;
}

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
  const status = statusOf(agent);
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

  return (
    <div className="group/agent relative">
      <HubCard
        href={`${base}/${agent.id}`}
        icon={<AgentIcon icon={agent.icon} seed={agent.id} size={32} />}
        title={agent.name}
        description={agent.description || "No description yet."}
        badge={
          status || agent.canEdit ? (
            // Flush right at rest; it slides aside for the menu button when that appears.
            <span
              className={
                agent.canEdit
                  ? "block transition-transform duration-[var(--dur-hover)] ease-[var(--ease-out)] group-focus-within/agent:-translate-x-8 group-hover/agent:-translate-x-8 motion-reduce:transition-none [@media(pointer:coarse)]:-translate-x-8"
                  : undefined
              }
            >
              {status ? <HubBadge tone={status.tone}>{status.label}</HubBadge> : null}
            </span>
          ) : undefined
        }
        footer={
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate">{triggersSummary(agent.triggers)}</span>
            <span className="truncate">
              {lastRunLine(agent)}
              {agent.waitingOn?.length
                ? ` · Waiting on ${agent.waitingOn.slice(0, 2).join(", ")}${
                    agent.waitingOn.length > 2 ? ` and ${agent.waitingOn.length - 2} more` : ""
                  }`
                : ""}
            </span>
          </span>
        }
        className={agent.enabled ? undefined : "[&_p]:opacity-70"}
      />
      {agent.canEdit ? (
        <div className="absolute right-2 top-2 opacity-0 transition-opacity duration-[var(--dur-hover)] focus-within:opacity-100 group-hover/agent:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`More for ${agent.name}`}
                className="easel-hover flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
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
                disabled={!agent.enabled}
              >
                Run now
              </MenuItem>
              <MenuItem
                icon={<Zap size={15} />}
                onSelect={() =>
                  act(
                    () => apiPatch(`/api/ai/agents/${agent.id}`, { enabled: !agent.enabled }),
                    agent.enabled ? "Turned off" : "Turned on",
                  )
                }
              >
                {agent.enabled ? "Turn off" : "Turn on"}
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
                      description: "It stops running and leaves this list. Its past runs are kept.",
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
  );
}

/** Templates: lighter than agents (no frame until the pointer is on them), so yours come first. */
function Templates({ base, hero }: { base: string; hero?: boolean }) {
  return (
    <HubSection
      title={hero ? undefined : "Start from a template"}
      className={hero ? undefined : "mt-12"}
    >
      <HubGallery>
        {AGENT_TEMPLATES.map((t) => (
          <HubCard
            key={t.id}
            href={`${base}/new?template=${t.id}`}
            icon={<AgentIcon icon={t.icon} size={28} seed={t.id} />}
            title={t.name}
            description={t.blurb}
            className="min-h-[96px] bg-transparent shadow-[inset_0_0_0_1px_var(--border)]"
          />
        ))}
      </HubGallery>
    </HubSection>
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

  return (
    <>
      <HubHeader
        title="Agents"
        description="Teammates you describe in plain words. They run when asked, on a schedule, or when something changes in the workspace."
        actions={
          canBuild ? (
            <Button variant="primary" asChild>
              <Link href={`${base}/new`}>
                <Plus size={15} /> New agent
              </Link>
            </Button>
          ) : null
        }
      />

      {error ? (
        <HubEmpty
          title="Couldn’t load agents"
          description={error}
          action={
            <Button size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      ) : shared === null ? (
        <div aria-busy>
          <HubGallery>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[132px]" radius={10} />
            ))}
          </HubGallery>
        </div>
      ) : shared.length === 0 ? (
        canBuild ? (
          <>
            <p className="mb-4 max-w-[60ch] text-[14px] leading-[1.5] text-[var(--text-secondary)]">
              No agents yet. Start from a template, or describe your own with New agent.
            </p>
            <Templates base={base} hero />
          </>
        ) : (
          <HubEmpty
            title="No agents yet"
            description="Agents your workspace shares will appear here."
          />
        )
      ) : (
        <>
          <HubSection title="Your agents">
            <HubGallery>
              {shared.map((a) => (
                <AgentCard key={a.id} agent={a} base={base} onChanged={() => void load()} />
              ))}
            </HubGallery>
          </HubSection>
          {canBuild ? <Templates base={base} /> : null}
        </>
      )}
      <WatchingList section="Watching for you" />
    </>
  );
}
