"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui/tooltip";
import { AiMark } from "../mark";
import { toggleAgentPanel, useAgentPanelOpen, useAgentUnread } from "./panel-state";

/**
 * The small, always-loaded ways into Easel Agent (the top-bar button). The panel itself loads
 * on demand, so the top bar does not carry the whole chat in its bundle.
 */

export const AGENT_SHORTCUT = "mod+j";

/** The violet dot for agent messages waiting to be read. */
export function UnreadBadge({ count, className }: { count: number; className?: string }) {
  if (!count) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--ai-fill)] px-[3px] text-[9px] font-semibold leading-none tabular-nums text-white",
        className,
      )}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

/** The top bar's way in. Its class comes from the top bar so it sits with its neighbours. */
export function AgentTopbarButton({ className }: { className: string }) {
  const ai = useAi();
  const open = useAgentPanelOpen();
  const unread = useAgentUnread(ai.can("agent"));
  if (!ai.can("agent")) return null;
  return (
    <Tooltip label="Easel Agent" shortcut={AGENT_SHORTCUT}>
      <button
        type="button"
        className={cn(className, "easel-tap-target relative", open && "bg-[var(--tb-hover)]")}
        onClick={toggleAgentPanel}
        aria-label={unread ? `Easel Agent (${unread} unread)` : "Easel Agent"}
        aria-pressed={open}
      >
        <AiMark size={16} />
        <UnreadBadge count={unread} />
      </button>
    </Tooltip>
  );
}
