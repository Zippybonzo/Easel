/**
 * Opens Easel Agent from anywhere in the app without importing it: the editor's "Ask the
 * agent", a database's "Ask about this", a custom agent's "Chat". The agent panel listens.
 */

export type OpenAgentRequest = {
  /** Text to put in the prompt. */
  prompt?: string;
  /** Send it straight away rather than waiting for Enter. */
  send?: boolean;
  /** Talk to this custom agent instead of Easel Agent. */
  agentId?: string;
  /** Continue this conversation. */
  threadId?: string;
  /** The page the question is about (defaults to the page that is open). */
  pageId?: string;
  /** Text the person had selected, attached as context. */
  selection?: string;
  mode?: "ask" | "research";
  /** Start a new conversation with Easel Agent rather than carrying on the one in the panel. */
  fresh?: boolean;
};

export const OPEN_AGENT_EVENT = "easel:open-agent";

export function openAgent(request: OpenAgentRequest = {}): void {
  window.dispatchEvent(new CustomEvent<OpenAgentRequest>(OPEN_AGENT_EVENT, { detail: request }));
}

/** For the listener: subscribes and returns the unsubscribe. */
export function onOpenAgent(handler: (request: OpenAgentRequest) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<OpenAgentRequest>).detail ?? {});
  window.addEventListener(OPEN_AGENT_EVENT, listener);
  return () => window.removeEventListener(OPEN_AGENT_EVENT, listener);
}
