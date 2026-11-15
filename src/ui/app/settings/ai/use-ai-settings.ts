"use client";

import { announceAiChanged } from "@/ai/context";
import type { AiFeature, AiGrant, AiUnavailableReason, WorkspaceAiSettings } from "@/ai/types";
import { ApiError, apiGet, apiPatch } from "@/lib/fetcher";
import type { SettingsInput } from "@/server/ai/config";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useRef, useState } from "react";

export type AiSettingsData = {
  reason: AiUnavailableReason | null;
  platformEnabled: boolean;
  grant: AiGrant;
  settings: WorkspaceAiSettings;
  features: Record<AiFeature, boolean>;
  spendMicros: number;
  teamspaces: { id: string; name: string; icon: string | null; access: string }[];
};

const URL = "/api/workspace/ai";

/** Folds a partial settings change into the settings, the way the server will. */
export function applyPatch(s: WorkspaceAiSettings, p: SettingsInput): WorkspaceAiSettings {
  return {
    features: { ...s.features, ...(p.features ?? {}) },
    access: { ...s.access, ...(p.access ?? {}) },
    models: { ...s.models, ...(p.models ?? {}) },
    permissions: { ...s.permissions, ...(p.permissions ?? {}) },
    privacy: { ...s.privacy, ...(p.privacy ?? {}) },
    instructions: p.instructions ?? s.instructions,
  };
}

/**
 * The workspace's AI grant and settings. `save` applies a change at once, sends it, and settles
 * on what the server says; a failed save puts the screen back and says so. After any save the
 * rest of the app is told, so menus and prompts update without a reload.
 */
export function useAiSettings() {
  const { toast } = useToast();
  const [data, setData] = useState<AiSettingsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const current = useRef<AiSettingsData | null>(null);
  current.current = data;

  const load = useCallback(() => {
    setError(null);
    apiGet<AiSettingsData>(URL)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load AI settings."));
  }, []);
  useEffect(load, [load]);

  const save = useCallback(
    async (
      patch: SettingsInput,
      message = "Saved",
      // Text that someone is typing must not be taken from them when a save fails, so it is
      // shown as saved only once the server has said so.
      { optimistic = true }: { optimistic?: boolean } = {},
    ): Promise<boolean> => {
      const before = current.current;
      if (!before) return false;
      const ticket = ++latest.current;
      if (optimistic) setData({ ...before, settings: applyPatch(before.settings, patch) });
      try {
        const next = await apiPatch<AiSettingsData>(URL, patch);
        if (ticket === latest.current) setData(next);
        toast(message);
        announceAiChanged();
        return true;
      } catch (e) {
        if (optimistic && ticket === latest.current) setData(before);
        toast(e instanceof ApiError ? e.message : "Could not save. Try again.", { tone: "error" });
        return false;
      }
    },
    [toast],
  );

  return { data, error, reload: load, save };
}

export type SaveAi = ReturnType<typeof useAiSettings>["save"];
