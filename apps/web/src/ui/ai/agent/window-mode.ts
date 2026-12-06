"use client";

import { readStorage, writeStorage } from "@/lib/storage";
import { useSyncExternalStore } from "react";

/**
 * How Easel Agent opens, remembered per browser (like the panel's width):
 *  - `sidebar`: the panel docked on the right, beside the page (how it always was);
 *  - `floating`: a card over the bottom-right corner, about two thirds of the window tall,
 *    which does not move the page;
 *  - `page`: no panel; the button, launcher and shortcut open a new chat on its own page.
 */
export type AgentWindowMode = "sidebar" | "floating" | "page";

export const AGENT_WINDOW_MODES: { value: AgentWindowMode; label: string }[] = [
  { value: "sidebar", label: "Sidebar" },
  { value: "floating", label: "Floating window" },
  { value: "page", label: "Full screen chat" },
];

const KEY = "easel:agent-window-mode";
const listeners = new Set<() => void>();

const isMode = (value: unknown): value is AgentWindowMode =>
  value === "sidebar" || value === "floating" || value === "page";

export function agentWindowMode(): AgentWindowMode {
  const raw = readStorage(KEY);
  return isMode(raw) ? raw : "sidebar";
}

export function setAgentWindowMode(mode: AgentWindowMode) {
  writeStorage(KEY, mode);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

export const useAgentWindowMode = (): AgentWindowMode =>
  useSyncExternalStore(subscribe, agentWindowMode, () => "sidebar");
