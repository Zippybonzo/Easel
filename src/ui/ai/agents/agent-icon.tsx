"use client";

import { AgentAvatar } from "../agent-avatar";

/** An agent's avatar: its doodle on a colour, or the emoji older agents have. `seed` picks a stable default. */
export function AgentIcon({
  icon,
  size = 36,
  className,
  seed = "",
}: {
  icon: string | null | undefined;
  size?: number;
  className?: string;
  seed?: string;
}) {
  return <AgentAvatar icon={icon} seed={seed} size={size} className={className} />;
}
