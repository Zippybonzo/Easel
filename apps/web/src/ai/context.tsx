"use client";

import { apiGet } from "@/lib/fetcher";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AI_FEATURES,
  type AiClientState,
  type AiFeature,
  type AiModelRef,
  DEFAULT_AI_SETTINGS,
} from "./types";

/**
 * What AI can do for the signed-in person in this workspace. The server resolves it once in the
 * workspace layout, so components render with the right answer on the first paint and no
 * component ever fetches "is AI on?" for itself.
 */

export const AI_OFF: AiClientState = {
  enabled: false,
  reason: "workspace_off",
  features: Object.fromEntries(AI_FEATURES.map((f) => [f, false])) as Record<AiFeature, boolean>,
  canBuild: false,
  isAdmin: false,
  models: {
    agent: [],
    customAgents: [],
    image: [],
    defaultAgent: null,
    defaultCustomAgent: null,
    fast: null,
    mail: null,
    defaultImage: null,
    effort: "auto",
  },
  permissions: DEFAULT_AI_SETTINGS.permissions,
};

type AiContextValue = AiClientState & {
  /** True when the feature is on for this person. The one check UI should gate on. */
  can: (feature: AiFeature) => boolean;
  /** Re-reads the state after an admin changes settings. */
  refresh: () => Promise<void>;
  modelName: (id: string | null | undefined) => string;
};

const AiContext = createContext<AiContextValue | null>(null);

const AI_CHANGED = "easel:ai-changed";

/** Tells every `useAi()` on the page to re-read its state. Call after saving AI settings. */
export const announceAiChanged = () => window.dispatchEvent(new Event(AI_CHANGED));

export function AiProvider({ initial, children }: { initial: AiClientState; children: ReactNode }) {
  const [state, setState] = useState(initial);

  // The layout sends a fresh object on every navigation; only a real change should re-render
  // everything that reads AI state.
  const signature = JSON.stringify(initial);
  useEffect(() => setState(initial), [signature]);

  const refresh = useCallback(async () => {
    try {
      setState(await apiGet<AiClientState>("/api/ai/status"));
    } catch {
      // Keeping the last known state beats flipping features off on a failed read.
    }
  }, []);

  useEffect(() => {
    const onChange = () => void refresh();
    window.addEventListener(AI_CHANGED, onChange);
    return () => window.removeEventListener(AI_CHANGED, onChange);
  }, [refresh]);

  const value = useMemo<AiContextValue>(() => {
    const names = new Map<string, string>();
    for (const list of [state.models.agent, state.models.customAgents, state.models.image])
      for (const m of list as AiModelRef[]) names.set(m.id, m.name);
    return {
      ...state,
      can: (feature) => state.enabled && state.features[feature],
      refresh,
      modelName: (id) => (id ? (names.get(id) ?? id.split("/").pop() ?? id) : "Default"),
    };
  }, [state, refresh]);

  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}

const OFF_VALUE: AiContextValue = {
  ...AI_OFF,
  can: () => false,
  refresh: async () => {},
  modelName: (id) => id ?? "Default",
};

/** Safe anywhere: outside a workspace (public pages, the login screen) AI is simply off. */
export const useAi = (): AiContextValue => useContext(AiContext) ?? OFF_VALUE;
