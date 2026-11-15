"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import type { UsageSummary } from "@/server/ai/usage";
import { Button } from "@/ui/button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SettingsSection, SettingsSkeleton } from "../primitives";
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

  const load = useCallback((next: UsageRangeKey) => {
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
        setSummary(res);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not load usage."))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => load(range), [load, range]);

  const names = useMemo(() => new Map(data.grant.models.map((m) => [m.id, m.name])), [data.grant]);

  return (
    <SettingsSection
      title="Credits and usage"
      description="What AI has cost this workspace. 1,000 credits are $1. Models that are free cost nothing."
    >
      {error && !summary ? (
        <div className="py-6 text-[14px]">
          <p className="text-[var(--text-secondary)]">{error}</p>
          <Button className="mt-3" variant="outline" onClick={() => load(range)}>
            Try again
          </Button>
        </div>
      ) : !summary ? (
        <SettingsSkeleton rows={4} />
      ) : (
        <div
          className="pt-3 transition-opacity duration-150"
          style={{ opacity: loading ? 0.55 : 1 }}
          aria-busy={loading}
        >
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
