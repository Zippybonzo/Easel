"use client";

import { apiGet } from "@/lib/fetcher";
import { useEffect, useSyncExternalStore } from "react";
import { useWorkspace } from "../../app/providers";

/**
 * Whether the agent panel is open (the top-bar button, the launcher and the shortcut all
 * toggle it) and how many agent messages wait unread. Module state, so every button agrees.
 */

type PanelState = { open: boolean };
let panel: PanelState = { open: false };
const panelListeners = new Set<() => void>();

/**
 * Asked before the panel opens: true means something else handled it (in "full screen chat" mode
 * the button opens a chat page instead), so the panel stays shut. Registered by the host.
 */
type OpenGate = () => boolean;
let openGate: OpenGate | null = null;
export function registerAgentOpenGate(gate: OpenGate): () => void {
  openGate = gate;
  return () => {
    if (openGate === gate) openGate = null;
  };
}

/** `force` opens the panel itself even in full screen mode (a request that carries a prompt). */
export function setAgentPanelOpen(open: boolean, options?: { force?: boolean }) {
  if (open && !options?.force && !panel.open && openGate?.()) return;
  if (panel.open === open) return;
  panel = { open };
  for (const listener of panelListeners) listener();
}
export const toggleAgentPanel = () => setAgentPanelOpen(!panel.open);

export const AGENT_SKILL_EVENT = "easel:agent-skill";
export type SkillPick = { id: string; name: string; description: string; icon: string | null };

/** Opens the panel with a skill chosen in the prompt, ready for the person's input. */
export function runSkillInPanel(skill: SkillPick) {
  setAgentPanelOpen(true, { force: true });
  // The composer mounts with the panel: hand the skill over once it is there.
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      window.dispatchEvent(new CustomEvent<SkillPick>(AGENT_SKILL_EVENT, { detail: skill })),
    ),
  );
}
export const agentPanelOpen = () => panel.open;

export function useAgentPanelOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      panelListeners.add(listener);
      return () => panelListeners.delete(listener);
    },
    () => panel.open,
    () => false,
  );
}

// ---------------------------------------------------------------------------------------------
// Unread agent messages, and the agents the person can talk to

type Unread = { count: number; agents: Record<string, number> };
let unread: Unread = { count: 0, agents: {} };
const unreadListeners = new Set<() => void>();
let inflight: Promise<void> | null = null;
// Asked again while a read was in flight: that read may predate what changed (a thread just
// opened and marked read), so one more follows it rather than the stale count staying put.
let again = false;

const notify = () => {
  for (const listener of unreadListeners) listener();
};

/** Re-reads the count: one indexed query. Never polls; called on signals. */
export function refreshAgentUnread(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = apiGet<Unread>("/api/ai/threads/unread")
    .then((r) => {
      if (r.count === unread.count && JSON.stringify(r.agents) === JSON.stringify(unread.agents))
        return;
      unread = { count: r.count, agents: r.agents ?? {} };
      notify();
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        void refreshAgentUnread();
      }
    });
  return inflight;
}

export type AgentLite = {
  id: string;
  name: string;
  icon: string | null;
  enabled: boolean;
  canEdit?: boolean;
};
let agents: AgentLite[] | null = null;
let agentsInflight: Promise<void> | null = null;

/** The workspace's custom agents the person can use, read once and on the same signals. */
export function refreshAgents(): Promise<void> {
  agentsInflight ??= apiGet<{ agents: AgentLite[] }>("/api/ai/agents?slim=1")
    .then((r) => {
      agents = (r.agents ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        icon: a.icon ?? null,
        enabled: a.enabled !== false,
        canEdit: a.canEdit,
      }));
      notify();
    })
    .catch(() => {})
    .finally(() => {
      agentsInflight = null;
    });
  return agentsInflight;
}

/** Saving an agent (the Platform editor) can call this so the sidebar picks it up at once. */
export const AGENTS_CHANGED_EVENT = "easel:ai-agents-changed";

/**
 * Keeps unread counts (and, with `withAgents`, the agent list) fresh without polling: on
 * mount, when the tab comes back into focus, when the workspace's notification count rises
 * (an agent messaging you sends a notification the shell already hears about), and when an
 * agent is saved.
 */
function useAgentSignals(enabled: boolean, withAgents: boolean) {
  const { unreadCount } = useWorkspace();
  useEffect(() => {
    if (!enabled) return;
    void refreshAgentUnread();
  }, [enabled, unreadCount]);
  useEffect(() => {
    if (!enabled || !withAgents) return;
    if (agents === null) void refreshAgents();
  }, [enabled, withAgents]);
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      void refreshAgentUnread();
      if (withAgents) void refreshAgents();
    };
    const onAgents = () => void refreshAgents();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    if (withAgents) window.addEventListener(AGENTS_CHANGED_EVENT, onAgents);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener(AGENTS_CHANGED_EVENT, onAgents);
    };
  }, [enabled, withAgents]);
}

const subscribeUnread = (listener: () => void) => {
  unreadListeners.add(listener);
  return () => unreadListeners.delete(listener);
};

export function useAgentUnread(enabled: boolean): number {
  useAgentSignals(enabled, false);
  return useSyncExternalStore(
    subscribeUnread,
    () => (enabled ? unread.count : 0),
    () => 0,
  );
}

const EMPTY_UNREAD: Unread = { count: 0, agents: {} };

/** For the sidebar: the agents, and unread per agent. */
export function useSidebarAgents(enabled: boolean, withAgents: boolean) {
  useAgentSignals(enabled, withAgents);
  const state = useSyncExternalStore(
    subscribeUnread,
    () => unread,
    () => EMPTY_UNREAD,
  );
  const list = useSyncExternalStore(
    subscribeUnread,
    () => agents,
    () => null,
  );
  return { unread: enabled ? state : EMPTY_UNREAD, agents: withAgents ? (list ?? []) : [] };
}
