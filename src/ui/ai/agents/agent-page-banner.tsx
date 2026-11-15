"use client";

import { EaselAgentFace } from "../agent-avatar";
import { AgentIcon } from "./agent-icon";

/**
 * The slim line at the top of an agent's own page, so nobody mistakes it for an ordinary page:
 * whose it is, and what each half is for. `agentId` null is Easel Agent.
 */
export function AgentPageBanner({
  agentId,
  name,
  icon,
}: { agentId: string | null; name: string; icon: string | null }) {
  return (
    <aside
      aria-label={`${name}’s page`}
      className="ai-rise mx-auto mb-3 flex w-full max-w-[900px] items-start gap-3 rounded-[8px] bg-[var(--bg-secondary)] px-3.5 py-3 text-[14px] leading-[1.5] text-[var(--text-secondary)]"
    >
      <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center">
        {agentId ? (
          <AgentIcon icon={icon} seed={agentId} size={22} />
        ) : (
          <EaselAgentFace size={22} className="text-[var(--text-secondary)]" />
        )}
      </span>
      <p className="min-w-0 [text-wrap:pretty]">
        <span className="font-medium text-[var(--text-primary)]">{name}</span> reads this page every
        time it works. Personality is up to you; Memory is what it has chosen to keep.
      </p>
    </aside>
  );
}
