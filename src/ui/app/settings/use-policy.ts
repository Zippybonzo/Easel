"use client";

import { ApiError, apiGet, apiPatch } from "@/lib/fetcher";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useState } from "react";

export type WorkspacePolicy = {
  publishing: "members" | "admins" | "off";
  allowSearchIndexing: boolean;
  guestInvites: "members" | "admins" | "off";
  exports: "members" | "admins";
  teamspaceCreation: "members" | "admins";
  defaultTeamspaceIds: string[];
  allowJoinLinks: boolean;
  allowPasswordSignup: boolean;
};

export function usePolicy() {
  const { toast } = useToast();
  const [policy, setPolicy] = useState<WorkspacePolicy | null>(null);

  useEffect(() => {
    apiGet<{ policy: WorkspacePolicy }>("/api/workspace/policy")
      .then((r) => setPolicy(r.policy))
      .catch(() => {});
  }, []);

  const update = useCallback(
    async (patch: Partial<WorkspacePolicy>) => {
      const before = policy;
      setPolicy((p) => (p ? { ...p, ...patch } : p));
      try {
        const res = await apiPatch<{ policy: WorkspacePolicy }>("/api/workspace/policy", patch);
        setPolicy(res.policy);
        toast("Saved");
        return true;
      } catch (e) {
        setPolicy(before);
        toast(e instanceof ApiError ? e.message : "Could not save", { tone: "error" });
        return false;
      }
    },
    [policy, toast],
  );

  return { policy, update };
}
