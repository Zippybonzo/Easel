"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiDelete, apiGet, apiPatch } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { presetById } from "@/server/ai/connections/presets";
import {
  HubCard,
  HubEmpty,
  HubGallery,
  HubHeader,
  HubList,
  HubRow,
  HubSection,
} from "@/ui/ai/hub/kit";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { MoreHorizontal, Pencil, Plug, Plus, Trash2 } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { AgentDTO, ConnectionDTO } from "../agents/lib";
import { PresetGlyph, RowMeta, StatusBadge, hostOf } from "./glyph";

/** The guided starting points shown while nothing is connected. */
const STARTERS = ["github", "linear", "atlassian"] as const;

export function ConnectionsList() {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const confirm = useConfirm();
  const router = useRouter();
  const { toast } = useToast();
  const base = workspacePath(workspace.slug, "ai/connections");
  const [list, setList] = useState<ConnectionDTO[] | null>(null);
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setList((await apiGet<{ connections: ConnectionDTO[] }>("/api/ai/connections")).connections);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t load connected tools.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // Which agents use a tool is a nicety: the list works without it.
  const canSeeAgents = ai.can("customAgents");
  useEffect(() => {
    if (!canSeeAgents) return;
    apiGet<{ agents: AgentDTO[] }>("/api/ai/agents")
      .then((res) => setAgents(res.agents))
      .catch(() => {});
  }, [canSeeAgents]);

  const usedBy = (id: string) =>
    agents.filter((a) => a.config.connectionIds.includes(id)).map((a) => a.name);

  const toggle = async (c: ConnectionDTO) => {
    const enabled = !c.enabled;
    setList((l) => l?.map((x) => (x.id === c.id ? { ...x, enabled } : x)) ?? l);
    try {
      await apiPatch(`/api/ai/connections/${c.id}`, { enabled });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save that.", { tone: "error" });
      void load();
    }
  };
  const remove = async (c: ConnectionDTO) => {
    const ok = await confirm({
      title: `Remove “${c.name}”?`,
      description: "Agents lose these tools straight away. The saved credential is deleted.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setList((l) => l?.filter((x) => x.id !== c.id) ?? l);
    try {
      await apiDelete(`/api/ai/connections/${c.id}`);
    } catch {
      toast("Couldn’t remove that tool", { tone: "error" });
      void load();
    }
  };

  const canConnect = ai.can("connectors");
  return (
    <>
      <HubHeader
        icon={<Plug size={36} className="text-[var(--text-secondary)]" />}
        title="Connected tools"
        description="Let agents use tools outside Easel, like GitHub or your own code. Each agent only gets the tools you give it, and only what its credential allows."
        actions={
          canConnect ? (
            <Button variant="primary" asChild>
              <Link href={`${base}/new`}>
                <Plus size={15} /> Connect a tool
              </Link>
            </Button>
          ) : null
        }
      />
      {error ? (
        <HubEmpty
          title="Connected tools couldn’t be loaded"
          description={error}
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      ) : list === null ? (
        <div className="flex flex-col gap-1" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[52px]" radius={8} />
          ))}
        </div>
      ) : list.length === 0 ? (
        <HubSection
          title="Start with"
          description="Nothing is connected yet. Pick one and setup takes about two minutes."
        >
          <HubGallery className="ai-rise">
            {STARTERS.map((id) => {
              const p = presetById(id);
              if (!p) return null;
              return (
                <HubCard
                  key={id}
                  icon={<PresetGlyph preset={p.id} name={p.name} size={32} />}
                  title={p.name}
                  description={p.blurb}
                  href={canConnect ? `${base}/new?preset=${p.id}` : undefined}
                  footer="Connect"
                />
              );
            })}
          </HubGallery>
          {/* Its own row rather than a fourth card, which would sit alone under three. */}
          <HubList className="ai-rise mt-2">
            <HubRow
              icon={<PresetGlyph preset="custom_mcp" name="Your own" />}
              title="Your own server or endpoint"
              description="Any remote MCP server, or your own code as one https endpoint."
              meta="See all options"
              href={canConnect ? `${base}/new` : undefined}
            />
          </HubList>
        </HubSection>
      ) : (
        <HubList className="ai-rise">
          {list.map((c) => {
            const names = usedBy(c.id);
            const host = hostOf(c.url);
            return (
              <HubRow
                key={c.id}
                href={`${base}/${c.id}`}
                icon={<PresetGlyph preset={c.preset} name={c.name} />}
                title={c.name}
                description={
                  host ??
                  (c.kind === "http"
                    ? "Your own endpoint"
                    : c.scope === "personal"
                      ? "Just you"
                      : "Workspace")
                }
                meta={
                  <RowMeta>
                    {names.length ? (
                      <span className="hidden max-w-[200px] truncate sm:inline">
                        Used by {names.slice(0, 2).join(", ")}
                        {names.length > 2 ? ` and ${names.length - 2} more` : ""}
                      </span>
                    ) : agents.length ? (
                      <span className="hidden sm:inline">No agents yet</span>
                    ) : null}
                    <StatusBadge c={c} />
                  </RowMeta>
                }
                trailing={
                  <>
                    <span className="hidden [@media(pointer:coarse)]:inline">
                      <StatusBadge c={c} />
                    </span>
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`More options for ${c.name}`}
                          className="easel-hover flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </MenuTrigger>
                      <MenuContent align="end" className="w-[200px]">
                        <MenuItem
                          icon={<Pencil size={15} />}
                          onSelect={() => router.push(`${base}/${c.id}`)}
                        >
                          Open
                        </MenuItem>
                        {c.canEdit ? (
                          <>
                            <MenuItem onSelect={() => void toggle(c)}>
                              {c.enabled ? "Turn off" : "Turn on"}
                            </MenuItem>
                            <MenuItem
                              icon={<Trash2 size={15} />}
                              destructive
                              onSelect={() => void remove(c)}
                            >
                              Remove
                            </MenuItem>
                          </>
                        ) : null}
                      </MenuContent>
                    </Menu>
                  </>
                }
              />
            );
          })}
        </HubList>
      )}
    </>
  );
}
