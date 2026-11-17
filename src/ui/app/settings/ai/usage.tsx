"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import type { UsageSummary } from "@/server/ai/usage";
import { Button } from "@/ui/button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SettingsEmpty, SettingsSection, SettingsSkeleton } from "../primitives";
import { type UsageRangeKey, UsageReport } from "./usage-report";
import type { AiSettingsData } from "./use-ai-settings";

type Loaded = UsageSummary & { range: UsageRangeKey; label: string };

/** The credits and usage dashboard. Switching the range fetches once; nothing polls. */
export function UsageSettings({ data }: { data: AiSettingsData }) {
  const [range, setRange] = useState<UsageRangeKey>("30");
  const [summary, setSummary] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const cache = useRef(new Map<UsageRangeKey, Loaded>());
  const request = useRef(0);

  const load = useCallback((next: UsageRangeKey) => {
    // Only the newest request may show its answer: with a slow 90-day query still out, picking
    // 7 days must not be overwritten when it finally lands.
    const ticket = ++request.current;
    const hit = cache.current.get(next);
    if (hit) {
      setSummary(hit);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    apiGet<Loaded>(`/api/workspace/ai/usage?range=${next}`)
      .then((res) => {
        cache.current.set(next, res);
        if (ticket === request.current) setSummary(res);
      })
      .catch((e) => {
        if (ticket === request.current)
          setError(e instanceof ApiError ? e.message : "Could not load usage.");
      })
      .finally(() => {
        if (ticket === request.current) setLoading(false);
      });
  }, []);
  useEffect(() => load(range), [load, range]);

  const names = useMemo(() => new Map(data.grant.models.map((m) => [m.id, m.name])), [data.grant]);

  return (
    <SettingsSection
      title="Credits and usage"
      description="What AI has cost this workspace. 1,000 credits are $1. Models that are free cost nothing."
    >
      {error && !summary ? (
        <SettingsEmpty
          action={
            <Button size="sm" variant="outline" onClick={() => load(range)}>
              Try again
            </Button>
          }
        >
          {error}
        </SettingsEmpty>
      ) : !summary ? (
        <SettingsSkeleton rows={4} />
      ) : (
        <div
          className="pt-3 transition-opacity duration-150"
          style={{ opacity: loading ? 0.55 : 1 }}
          aria-busy={loading}
        >
          {error ? (
            <p role="alert" className="mb-3 text-[13px] text-[var(--danger-text)]">
              {error}{" "}
              <button
                type="button"
                className="rounded-[4px] underline underline-offset-2 outline-none focus-visible:shadow-[var(--shadow-focus)]"
                onClick={() => load(range)}
              >
                Try again
              </button>
            </p>
          ) : null}
          <UsageReport
            summary={summary}
            range={range}
            onRange={setRange}
            rangeLabel={summary.label}
            modelName={(id) => names.get(id) ?? id.split("/").pop() ?? id}
          />
        </div>
      )}
    </SettingsSection>
  );
}
