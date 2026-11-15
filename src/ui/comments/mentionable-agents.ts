"use client";

import { useAi } from "@/ai/context";
import { apiGet, workspaceHeaders } from "@/lib/fetcher";
import { useEffect, useState } from "react";

/** An agent the person can @-mention, in a comment or in a page. `id` is "easel" for Easel Agent. */
export type MentionableAgent = { id: string; name: string; icon: string | null };

const TTL_MS = 60_000;
let cache: { key: string; at: number; value: Promise<MentionableAgent[]> } | null = null;

/** The agents this person may mention, fetched once a minute (shared by every box that asks). */
export function loadMentionableAgents(): Promise<MentionableAgent[]> {
  const key = workspaceHeaders()["x-easel-workspace"] ?? "";
  if (cache && cache.key === key && Date.now() - cache.at < TTL_MS) return cache.value;
  const value = apiGet<{ agents: MentionableAgent[] }>("/api/ai/mentionable")
    .then((r) => r.agents ?? [])
    .catch(() => {
      cache = null;
      return [] as MentionableAgent[];
    });
  cache = { key, at: Date.now(), value };
  return value;
}

/** Nothing is fetched where AI is off or the person can use neither Easel Agent nor custom agents. */
export function useMentionableAgents(): MentionableAgent[] {
  const ai = useAi();
  const on = ai.enabled && (ai.can("agent") || ai.can("customAgents"));
  const [agents, setAgents] = useState<MentionableAgent[]>([]);
  useEffect(() => {
    if (!on) return setAgents([]);
    let live = true;
    void loadMentionableAgents().then((found) => live && setAgents(found));
    return () => {
      live = false;
    };
  }, [on]);
  return agents;
}
