"use client";

/**
 * A custom agent set into a page: its name and what it does, a prompt, and its answer streamed
 * in place. The editor's `agentEmbed` block renders this and owns nothing else about agents.
 */
export type EmbeddedAgentProps = {
  /** Null shows the picker ("Choose an agent"). */
  agentId: string | null;
  /** The page the block sits on: the agent is told it is being asked from here. */
  pageId: string;
  /** Whether the viewer may change which agent the block shows. */
  editable: boolean;
  onPick: (agentId: string) => void;
};

export function EmbeddedAgent(_props: EmbeddedAgentProps) {
  return null;
}
