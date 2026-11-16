"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { ExternalLink, EyeOff, MoreHorizontal, Pencil } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar, EaselAgentFace } from "../agent-avatar";
import { type AgentLite, useSidebarAgents } from "./panel-state";

/**
 * The rows of the sidebar's Agents section: Easel Agent first (it opens the hub), then the
 * custom agents this person can use, each opening its conversation in the agent panel, with a
 * dot when it has written to them. The section frame (header, collapse, "+") is the sidebar's.
 */

const SHOWN = 8;

const rowClass =
  "easel-sidebar-row easel-hover group relative flex min-w-0 items-center gap-2 rounded-[6px] pl-1 pr-1 text-[14px] text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]";

async function openAgentConversation(agent: AgentLite) {
  // An agent that keeps one conversation opens on it: where you talk to it and where
  // everything it does for you lands. Otherwise its latest conversation with you, if any.
  const main = await apiGet<{ threadId: string | null }>(`/api/ai/agents/${agent.id}/conversation`)
    .then((r) => r.threadId)
    .catch(() => null);
  if (main) return openAgent({ threadId: main });
  const found = await apiGet<{ threads: { id: string; agentId: string | null; kind: string }[] }>(
    "/api/ai/threads?limit=50",
  ).catch(() => ({ threads: [] }));
  const thread = found.threads.find((t) => t.agentId === agent.id);
  openAgent(thread ? { threadId: thread.id } : { agentId: agent.id });
}

export function SidebarAgentRows() {
  const ai = useAi();
  const pathname = usePathname();
  const router = useRouter();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const custom = ai.can("customAgents");
  const { unread, agents } = useSidebarAgents(ai.can("agent") || custom, custom);
  const hub = workspacePath(workspace.slug, "ai");
  const shown = agents.filter((a) => a.enabled).slice(0, SHOWN);
  const more = agents.filter((a) => a.enabled).length > SHOWN;
  const easelUnread = unread.count - Object.values(unread.agents).reduce((n, v) => n + v, 0);

  const mute = async (agent: AgentLite) => {
    try {
      await apiPost(`/api/ai/agents/${agent.id}/mute`);
      toast(`${agent.name} won’t message you any more`);
    } catch {
      toast("Couldn’t mute that agent. Try again.", { tone: "error" });
    }
  };

  return (
    <div className="flex flex-col">
      {ai.can("agent") ? (
        <Link
          href={hub}
          aria-current={pathname === hub ? "page" : undefined}
          className={cn(
            rowClass,
            "outline-none focus-visible:outline-offset-[-2px]",
            pathname.startsWith(hub) && "bg-[var(--sidebar-active,var(--bg-active))] font-medium",
          )}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
            <EaselAgentFace size={20} still />
          </span>
          <span className="min-w-0 flex-1 truncate">Easel Agent</span>
          {easelUnread > 0 ? (
            <span
              className="mr-1 h-2 w-2 shrink-0 rounded-full bg-[var(--ai)]"
              aria-label={`${easelUnread} unread`}
            />
          ) : null}
        </Link>
      ) : null}
      {shown.map((agent) => (
        <div key={agent.id} className={rowClass}>
          <button
            type="button"
            onClick={() => void openAgentConversation(agent)}
            className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:shadow-[var(--shadow-focus)]"
          >
            <AgentAvatar icon={agent.icon} seed={agent.id} size={20} />
            <span
              className={cn("min-w-0 flex-1 truncate", unread.agents[agent.id] && "font-medium")}
            >
              {agent.name}
            </span>
          </button>
          {unread.agents[agent.id] ? (
            <span
              className="mr-1 h-2 w-2 shrink-0 rounded-full bg-[var(--ai)] group-hover:hidden"
              aria-label={`${unread.agents[agent.id]} unread`}
            />
          ) : null}
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`More options for ${agent.name}`}
                className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              >
                <MoreHorizontal size={14} />
              </button>
            </MenuTrigger>
            <MenuContent align="start" className="w-[200px]">
              <MenuItem
                icon={<ExternalLink size={15} />}
                onSelect={() => void openAgentConversation(agent)}
              >
                Open
              </MenuItem>
              {agent.canEdit ? (
                <MenuItem
                  icon={<Pencil size={15} />}
                  onSelect={() => router.push(`${hub}/agents/${agent.id}`)}
                >
                  Edit
                </MenuItem>
              ) : null}
              <MenuItem icon={<EyeOff size={15} />} onSelect={() => void mute(agent)}>
                Mute
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      ))}
      {more ? (
        <Link href={`${hub}/agents`} className={cn(rowClass, "text-[var(--text-secondary)]")}>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <MoreHorizontal size={16} />
          </span>
          <span className="truncate">More</span>
        </Link>
      ) : null}
    </div>
  );
}
