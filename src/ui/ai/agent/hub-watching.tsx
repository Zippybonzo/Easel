"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { ApiError, apiDelete, apiGet } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import type { WatchDTO } from "@/server/ai/agents/watchers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Eye } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "../../app/providers";
import { HubEmpty, HubList, HubRow, HubSection } from "../hub/kit";

const CADENCE: Record<WatchDTO["cadence"], string> = {
  soon: "Looks soon after changes settle",
  hourly: "Hourly digest",
  daily: "Daily digest",
};

const EXAMPLE = "Keep an eye on the Launch plan and tell me if the date moves.";

/**
 * What Easel Agent has been asked to keep an eye on (“tell me if the launch date moves”). These
 * are agents too, but personal: they live on the Watching screen, not in the gallery of shared
 * agents. `watches` is null until the first answer arrives.
 */
function useWatches() {
  const ai = useAi();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [watches, setWatches] = useState<WatchDTO[] | null>(null);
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
      setWatches((list) => list?.filter((w) => w.id !== watch.id) ?? null);
      toast("Stopped watching");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t stop that. Try again.", {
        tone: "error",
      });
    } finally {
      setStopping(null);
    }
  };

  return { allowed, watches, stopping, stop };
}

/** The Watching screen's content: each watcher with what it looks at, how often, and Stop. */
export function WatchingList({
  section,
}: {
  /**
   * Shown as a titled section of another page (Agents) rather than as a page of its own: it
   * appears only once something is being watched, since the Watching tab covers the rest.
   */
  section?: string;
} = {}) {
  const { allowed, watches, stopping, stop } = useWatches();
  if (!allowed) return null;
  if (section) {
    if (!watches?.length) return null;
    return (
      <HubSection title={section} className="mt-12">
        <WatchingRows watches={watches} stopping={stopping} stop={stop} />
      </HubSection>
    );
  }

  if (watches === null)
    return (
      <div className="flex flex-col" aria-hidden>
        {[0, 1].map((i) => (
          <div key={i} className="flex items-start gap-3 px-2 py-2.5">
            <Skeleton className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-1/3" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    );

  if (!watches.length)
    return (
      <HubEmpty
        icon={<Eye size={18} />}
        title="Nothing is being watched yet"
        description={`Ask Easel Agent: “${EXAMPLE}”`}
        action={
          <Button variant="outline" onClick={() => openAgent({ prompt: EXAMPLE, send: false })}>
            Try it
          </Button>
        }
      />
    );

  return <WatchingRows watches={watches} stopping={stopping} stop={stop} />;
}

/** On the Chat tab: one quiet row pointing at the Watching screen. Nothing until there is one. */
export function WatchingSummary() {
  const { workspace } = useWorkspace();
  const { allowed, watches } = useWatches();
  if (!allowed || !watches?.length) return null;
  return (
    <HubSection>
      <HubList>
        <HubRow
          href={workspacePath(workspace.slug, "ai/watching")}
          icon={<Eye size={18} />}
          title={`Watching ${watches.length} ${watches.length === 1 ? "thing" : "things"}`}
          meta="See all"
        />
      </HubList>
    </HubSection>
  );
}

/** The watches, one row each, with a way to stop each one. */
function WatchingRows({
  watches,
  stopping,
  stop,
}: {
  watches: NonNullable<ReturnType<typeof useWatches>["watches"]>;
  stopping: ReturnType<typeof useWatches>["stopping"];
  stop: ReturnType<typeof useWatches>["stop"];
}) {
  return (
    <HubList>
      {watches.map((w) => (
        <li key={w.id} className="flex items-start gap-3 rounded-[8px] px-2 py-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
            <Eye size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-medium leading-[20px]">
              {w.places.length ? w.places.join(", ") : w.name}
            </div>
            {w.what ? (
              <div className="line-clamp-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                {w.what}
              </div>
            ) : null}
            <div className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-tertiary)]">
              {CADENCE[w.cadence]}
              {w.lookedAt ? ` · last looked ${relativeTime(w.lookedAt)}` : " · hasn’t looked yet"}
              {w.enabled ? "" : " · off"}
            </div>
          </div>
          <Button
            size="md"
            variant="subtle"
            className="easel-tap-target -mr-1 shrink-0"
            loading={stopping === w.id}
            aria-label={`Stop watching ${w.places.length ? w.places.join(", ") : w.name}`}
            onClick={() => void stop(w)}
          >
            Stop
          </Button>
        </li>
      ))}
    </HubList>
  );
}
