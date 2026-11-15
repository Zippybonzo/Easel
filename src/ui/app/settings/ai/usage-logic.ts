import type { UsageTotals } from "@/server/ai/usage";

/**
 * What the period's total has that a breakdown's rows do not add up to, or null when the rows
 * cover everything. The server's breakdowns leave things out on purpose: the by-person table
 * has no row for runs nobody started (schedules, webhooks), the by-agent table none for work
 * that did not come from a custom agent, and the by-model table stops at its busiest 30. Without
 * a row for the rest, the shares on screen would not add up to the totals above them.
 */
export function remainderOf(rows: UsageTotals[], totals: UsageTotals): UsageTotals | null {
  const left = (pick: (t: UsageTotals) => number) =>
    Math.max(0, pick(totals) - rows.reduce((sum, r) => sum + pick(r), 0));
  const rest: UsageTotals = {
    requests: left((t) => t.requests),
    promptTokens: left((t) => t.promptTokens),
    completionTokens: left((t) => t.completionTokens),
    cachedTokens: left((t) => t.cachedTokens),
    costMicros: left((t) => t.costMicros),
  };
  return rest.requests > 0 || rest.costMicros > 0 ? rest : null;
}
