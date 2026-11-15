"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiDelete, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { WatchDTO } from "@/server/ai/agents/watchers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Eye } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useState } from "react";

const CADENCE: Record<WatchDTO["cadence"], string> = {
  soon: "Looks soon after changes settle",
  hourly: "Hourly digest",
  daily: "Daily digest",
};

/**
 * What Easel Agent has been asked to keep an eye on (“tell me if the launch date moves”), each
 * with a Stop button. These are agents too, but personal: they live here, not in the gallery
 * of shared agents. Nothing is drawn until there is something to show.
 */
export function WatchingList() {
  const ai = useAi();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [watches, setWatches] = useState<WatchDTO[]>([]);
  const [stopping, setStopping] = useState<string | null>(null);
  const allowed = ai.can("customAgents");

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ watches: WatchDTO[] }>("/api/ai/watches");
      setWatches(res.watches);
    } catch {
      setWatches([]);
    }
  }, []);
  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed || !watches.length) return null;

  const stop = async (watch: WatchDTO) => {
    if (
      !(await confirm({
        title: "Stop watching?",
        description: `“${watch.name}” will stop looking and won’t message you again. Its past messages stay in your conversations.`,
        confirmLabel: "Stop watching",
      }))
    )
      return;
    setStopping(watch.id);
    try {
      await apiDelete(`/api/ai/watches/${watch.id}`);
      setWatches((list) => list.filter((w) => w.id !== watch.id));
      toast("Stopped watching");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t stop that. Try again.", {
        tone: "error",
      });
    } finally {
      setStopping(null);
    }
  };

  return (
    <section aria-labelledby="watching" className="mt-12">
      <h2 id="watching" className="mb-2 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
        Watching
      </h2>
      <ul className="divide-y divide-[var(--border)] rounded-[12px] border border-[var(--border)]">
        {watches.map((w) => (
          <li key={w.id} className="flex items-start gap-3 px-3 py-2.5">
            <Eye size={16} className="mt-0.5 shrink-0 text-[var(--text-tertiary)]" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-medium leading-[20px]">
                {w.places.length ? w.places.join(", ") : w.name}
              </div>
              {w.what ? (
                <div className="line-clamp-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                  {w.what}
                </div>
              ) : null}
              <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">
                {CADENCE[w.cadence]}
                {w.lookedAt ? ` · last looked ${relativeTime(w.lookedAt)}` : ""}
                {w.enabled ? "" : " · off"}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              loading={stopping === w.id}
              onClick={() => void stop(w)}
            >
              Stop
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
