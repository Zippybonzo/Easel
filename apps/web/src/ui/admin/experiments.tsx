"use client";

import { api } from "@/lib/fetcher";
import { KNOWN_PLAN_IDS } from "@/lib/flags";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { SplitSquareVertical } from "@/ui/icons";
import { Checkbox, Input, Select, Textarea } from "@/ui/inputs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Can } from "./access";
import { Badge, Section, SectionNote, When } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr } from "./table";

export type ExperimentListRow = {
  id: string;
  key: string;
  name: string;
  status: "draft" | "running" | "paused" | "concluded";
  variantsJson: { key: string; weight: number }[];
  unit: "user" | "workspace";
  trafficPercent: number;
  goal: string;
  winner: string | null;
  createdAt: string;
  startedAt: string | null;
};

/** "control 50 · new 50" without the arithmetic: weights as shares of their total. */
export function variantSplit(variants: { key: string; weight: number }[]): string {
  const total = variants.reduce((n, v) => n + v.weight, 0) || 1;
  return variants.map((v) => `${v.key} ${Math.round((v.weight / total) * 100)}%`).join(" · ");
}

type Draft = {
  key: string;
  name: string;
  description: string;
  goal: string;
  unit: "user" | "workspace";
  traffic: string;
  variants: string;
  planIds: string[];
};

const blank: Draft = {
  key: "",
  name: "",
  description: "",
  goal: "",
  unit: "workspace",
  traffic: "100",
  variants: "control: 50\nnew: 50",
  planIds: [],
};

/** "control: 50" lines into variants; a line without a number weighs 1. */
export function parseVariants(text: string): { key: string; weight: number }[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [key, w] = l.split(/[:=\s]+/);
      const weight = w === undefined || w === "" ? 1 : Number(w);
      return { key: (key ?? "").toLowerCase(), weight };
    });
}

export function ExperimentsScreen({ experiments }: { experiments: ExperimentListRow[] }) {
  const act = useAdminAction();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [d, setD] = useState<Draft>(blank);
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const variants = parseVariants(d.variants);
  const traffic = Number(d.traffic);
  const valid =
    d.key.trim() &&
    d.name.trim() &&
    variants.length >= 2 &&
    variants.every((v) => Number.isFinite(v.weight)) &&
    Number.isInteger(traffic) &&
    traffic >= 1 &&
    traffic <= 100;

  return (
    <>
      <Section
        title="All experiments"
        actions={
          <Can scope="experiments.write">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setD(blank);
                setCreating(true);
              }}
            >
              New experiment
            </Button>
          </Can>
        }
      >
        <SectionNote>
          Split a feature between variants and see which one moves a goal. Each workspace (or
          person) always sees the same variant, and only people who actually saw the experiment
          count in its results.
        </SectionNote>
        {experiments.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Experiment</Th>
                <Th>Split</Th>
                <Th>Goal</Th>
                <Th>Started</Th>
                <Th>
                  <span className="sr-only">Status</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {experiments.map((e) => (
                <Tr key={e.id}>
                  <Td className="max-w-[240px]">
                    <Link
                      href={`/admin/experiments/${e.id}`}
                      className="block truncate font-medium outline-none hover:underline focus-visible:shadow-[var(--shadow-focus)]"
                    >
                      {e.name}
                    </Link>
                    <div className="truncate font-mono text-[12px] text-[var(--text-tertiary)]">
                      {e.key}
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    {variantSplit(e.variantsJson)}
                    {e.trafficPercent < 100 ? ` · ${e.trafficPercent}% of traffic` : ""}
                  </Td>
                  <Td className="whitespace-nowrap font-mono text-[13px] text-[var(--text-secondary)]">
                    {e.goal || "—"}
                  </Td>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    {e.startedAt ? <When at={e.startedAt} /> : "—"}
                  </Td>
                  <Td className="text-right">
                    <Badge tone={e.status}>{e.winner ? `Won: ${e.winner}` : e.status}</Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            icon={<SplitSquareVertical size={16} />}
            title="No experiments yet"
            description="Create one to test a new feature on part of your workspaces before it ships to everyone."
          />
        )}
      </Section>

      <ConfirmDialog
        open={creating}
        onOpenChange={setCreating}
        title="New experiment"
        description="It starts as a draft, so nothing changes for anyone until you start it."
        confirmLabel="Create draft"
        confirmDisabled={!valid}
        onConfirm={async () => {
          const res = await act(
            () =>
              api<{ experiment: { id: string } }>("/api/admin/experiments", {
                method: "POST",
                json: {
                  key: d.key.trim(),
                  name: d.name.trim(),
                  description: d.description.trim() || undefined,
                  goal: d.goal.trim() || undefined,
                  unit: d.unit,
                  trafficPercent: traffic,
                  variants,
                  planIds: d.planIds,
                },
              }),
            "Experiment created",
            { refresh: false },
          );
          const id = (res as { experiment?: { id: string } } | undefined)?.experiment?.id;
          router.push(id ? `/admin/experiments/${id}` : "/admin/experiments");
        }}
      >
        <div className="mb-3 flex flex-col gap-4">
          <div>
            <label htmlFor="exp-name" className={adminLabelClass}>
              Name
            </label>
            <Input
              id="exp-name"
              value={d.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="Upgrade banner wording"
            />
          </div>
          <div>
            <label htmlFor="exp-key" className={adminLabelClass}>
              Key
            </label>
            <Input
              id="exp-key"
              value={d.key}
              onChange={(e) => set({ key: e.target.value.toLowerCase() })}
              placeholder="upgrade-banner"
              spellCheck={false}
              autoCapitalize="off"
              className="font-mono"
            />
            <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
              What the code asks for:{" "}
              <code className="font-mono">experimentVariant("key", ctx)</code>
            </p>
          </div>
          <div>
            <label htmlFor="exp-goal" className={adminLabelClass}>
              Goal event
            </label>
            <Input
              id="exp-goal"
              value={d.goal}
              onChange={(e) => set({ goal: e.target.value })}
              placeholder="upgrade_requested"
              spellCheck={false}
              autoCapitalize="off"
              className="font-mono"
            />
          </div>
          <div>
            <label htmlFor="exp-variants" className={adminLabelClass}>
              Variants and weights
            </label>
            <Textarea
              id="exp-variants"
              rows={3}
              value={d.variants}
              onChange={(e) => set({ variants: e.target.value })}
              className="font-mono text-[13px]"
            />
            <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
              One per line. The first is control, what people see today.
            </p>
          </div>
          <div className="flex flex-wrap gap-4">
            <div>
              <span className={adminLabelClass}>Split by</span>
              <Select
                value={d.unit}
                onValueChange={(v) => set({ unit: v === "user" ? "user" : "workspace" })}
                options={[
                  { value: "workspace", label: "Workspace" },
                  { value: "user", label: "Person" },
                ]}
                aria-label="Split by"
                className="w-[140px] justify-between bg-[var(--bg-hover)]"
              />
            </div>
            <div>
              <label htmlFor="exp-traffic" className={adminLabelClass}>
                Traffic in the test (%)
              </label>
              <Input
                id="exp-traffic"
                inputMode="numeric"
                value={d.traffic}
                onChange={(e) => set({ traffic: e.target.value })}
                className="w-[120px]"
              />
            </div>
          </div>
          <div>
            <span className={adminLabelClass}>Only these plans</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {KNOWN_PLAN_IDS.map((id) => (
                <label key={id} className="flex items-center gap-2 text-[14px] capitalize">
                  <Checkbox
                    checked={d.planIds.includes(id)}
                    onCheckedChange={(on) =>
                      set({ planIds: on ? [...d.planIds, id] : d.planIds.filter((p) => p !== id) })
                    }
                    aria-label={id}
                  />
                  {id}
                </label>
              ))}
            </div>
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
