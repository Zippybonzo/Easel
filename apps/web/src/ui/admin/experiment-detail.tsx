"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Select } from "@/ui/inputs";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Can } from "./access";
import { Badge, Section, SectionNote, Stat, When } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { type ExperimentListRow, variantSplit } from "./experiments";
import { Table, Td, Th, Tr } from "./table";

type Result = {
  variant: string;
  exposures: number;
  conversions: number;
  rate: number;
  lift: number | null;
  pValue: number | null;
};

type Detail = ExperimentListRow & {
  description: string;
  endedAt: string | null;
  planIds: string[];
};

const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

/** Plain words for a p-value, so nobody has to remember what 0.07 means. */
function verdict(r: Result): { text: string; tone: "good" | "bad" | "wait" } {
  if (r.pValue === null || r.exposures < 30) return { text: "Not enough data yet", tone: "wait" };
  if (r.pValue < 0.05)
    return (r.lift ?? 0) >= 0
      ? { text: "Better than control", tone: "good" }
      : { text: "Worse than control", tone: "bad" };
  return { text: "No clear difference yet", tone: "wait" };
}

export function ExperimentDetail({
  experiment,
  results,
}: {
  experiment: Detail;
  results: { rows: Result[]; totalExposures: number; leader: string | null };
}) {
  const act = useAdminAction();
  const router = useRouter();
  const [dialog, setDialog] = useState<null | "start" | "conclude" | "delete">(null);
  const [winner, setWinner] = useState<string>(experiment.winner ?? "");
  const post =
    (action: string, extra: object = {}) =>
    (reason: string) =>
      act(
        () =>
          api(`/api/admin/experiments/${experiment.id}`, {
            method: "POST",
            json: { action, reason: reason || undefined, ...extra },
          }),
        "Experiment updated",
      );
  const { status } = experiment;
  const maxRate = Math.max(...results.rows.map((r) => r.rate), 0.0001);

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Status" value={<Badge tone={status}>{status}</Badge>} />
        <Stat
          label="Seen by"
          value={results.totalExposures.toLocaleString()}
          hint={`${experiment.unit}s`}
        />
        <Stat
          label="Goal"
          value={<span className="font-mono text-[14px]">{experiment.goal || "—"}</span>}
        />
        <Stat
          label={experiment.endedAt ? "Ended" : "Started"}
          value={
            experiment.endedAt || experiment.startedAt ? (
              <When at={experiment.endedAt ?? experiment.startedAt} />
            ) : (
              "—"
            )
          }
        />
      </div>

      <Section
        title="Results"
        actions={
          <Can scope="experiments.write">
            <div className="flex gap-2">
              {status === "draft" ? (
                <>
                  <Button size="sm" variant="danger" onClick={() => setDialog("delete")}>
                    Delete
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setDialog("start")}>
                    Start experiment
                  </Button>
                </>
              ) : null}
              {status === "running" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void post("pause")("").catch(() => {})}
                >
                  Pause
                </Button>
              ) : null}
              {status === "paused" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void post("resume")("").catch(() => {})}
                >
                  Resume
                </Button>
              ) : null}
              {status === "running" || status === "paused" ? (
                <Button size="sm" variant="primary" onClick={() => setDialog("conclude")}>
                  Conclude…
                </Button>
              ) : null}
            </div>
          </Can>
        }
      >
        <SectionNote>
          Split {variantSplit(experiment.variantsJson)}
          {experiment.trafficPercent < 100
            ? `, with ${experiment.trafficPercent}% of traffic in the test`
            : ""}
          . Control is {experiment.variantsJson[0]?.key}.
          {experiment.winner ? ` ${experiment.winner} won and is now shown to everyone.` : ""}
        </SectionNote>
        <Table>
          <thead>
            <tr>
              <Th>Variant</Th>
              <Th className="text-right">Seen</Th>
              <Th className="text-right">Converted</Th>
              <Th className="min-w-[160px]">Rate</Th>
              <Th className="text-right">Lift</Th>
              <Th>Verdict</Th>
            </tr>
          </thead>
          <tbody>
            {results.rows.map((r, i) => {
              const v = i === 0 ? null : verdict(r);
              return (
                <Tr key={r.variant}>
                  <Td className="whitespace-nowrap font-medium">
                    {r.variant}
                    {i === 0 ? (
                      <span className="ml-1.5 text-[12px] font-normal text-[var(--text-tertiary)]">
                        control
                      </span>
                    ) : null}
                    {results.leader === r.variant ? (
                      <span className="ml-1.5">
                        <Badge tone="running">Leading</Badge>
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-right">{r.exposures.toLocaleString()}</Td>
                  <Td className="text-right">{r.conversions.toLocaleString()}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-(--dur-fade) ease-(--ease-out)"
                          style={{ width: `${Math.round((r.rate / maxRate) * 100)}%` }}
                        />
                      </div>
                      <span className="tabular-nums">{pct(r.rate)}</span>
                    </div>
                  </Td>
                  <Td className="text-right tabular-nums text-[var(--text-secondary)]">
                    {r.lift === null ? "—" : `${r.lift >= 0 ? "+" : ""}${pct(r.lift, 0)}`}
                  </Td>
                  <Td
                    className={
                      v?.tone === "good"
                        ? "text-[var(--success-text,var(--text-primary))]"
                        : v?.tone === "bad"
                          ? "text-[var(--danger-text)]"
                          : "text-[var(--text-secondary)]"
                    }
                  >
                    {v ? v.text : "—"}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
        <p className="mt-3 max-w-[64ch] text-[12px] leading-[18px] text-[var(--text-tertiary)]">
          “Better” and “worse” mean a two-sided test against control gives p below 0.05. With few
          workspaces, expect to wait: the result is only trustworthy once each variant has a few
          hundred exposures.
        </p>
      </Section>

      <Section title="Use it in code">
        <pre className="easel-scroll overflow-x-auto rounded-[8px] bg-[var(--bg-hover)] px-3.5 py-3 font-mono text-[12.5px] leading-[19px]">
          {`const ctx = await flagContext({ userId, workspaceId });
const variant = await experimentVariant("${experiment.key}", ctx);
// "${experiment.variantsJson.map((v) => v.key).join('" | "')}"

// when they do the thing you are measuring:
await trackExperimentEvent("${experiment.goal || "your_goal_event"}", ctx);`}
        </pre>
      </Section>

      <ConfirmDialog
        open={dialog === "start"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Start this experiment?"
        description="People start seeing variants straight away. Variants, goal and split can no longer change."
        confirmLabel="Start experiment"
        onConfirm={post("start")}
      />
      <ConfirmDialog
        open={dialog === "conclude"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Conclude this experiment?"
        description="Pick a winner to show it to everyone, or none to go back to control for everyone."
        confirmLabel="Conclude"
        reasonLabel="What you decided"
        reasonPlaceholder="For example: new wording lifted requests by 18%"
        minReason={0}
        onConfirm={(reason) => post("conclude", { winner: winner || null })(reason)}
      >
        <div className="mb-3">
          <label htmlFor="exp-winner" className={adminLabelClass}>
            Winner
          </label>
          <Select
            id="exp-winner"
            value={winner || "none"}
            onValueChange={(v) => setWinner(v === "none" ? "" : v)}
            options={[
              { value: "none", label: "No winner (back to control)" },
              ...experiment.variantsJson.map((v) => ({ value: v.key, label: v.key })),
            ]}
            className="w-full justify-between bg-[var(--bg-hover)]"
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete this draft?"
        confirmLabel="Delete draft"
        destructive
        onConfirm={async () => {
          await act(
            () => api(`/api/admin/experiments/${experiment.id}`, { method: "DELETE" }),
            "Draft deleted",
            { refresh: false },
          );
          router.push("/admin/experiments");
        }}
      />
    </>
  );
}
