"use client";

import { apiPut } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Input, Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useAdminCan } from "./access";

/** The platform switch for approving server-less requests without a review. */
export function AutoApproveCard({
  initial,
}: {
  initial: { enabled: boolean; maxPerPerson: number };
}) {
  const canWrite = useAdminCan("settings.write");
  const id = useId();
  const router = useRouter();
  const { toast } = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [max, setMax] = useState(String(initial.maxPerPerson));
  const [saving, setSaving] = useState(false);
  const cap = Number(max);
  const valid = Number.isInteger(cap) && cap >= 1 && cap <= 20;
  const dirty = enabled !== initial.enabled || cap !== initial.maxPerPerson;

  const save = async (next = { enabled, maxPerPerson: cap }) => {
    setSaving(true);
    try {
      await apiPut("/api/admin/settings", { autoApprove: next });
      toast(next.enabled ? "Automatic approval is on" : "Automatic approval is off", {
        tone: "success",
      });
      router.refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn’t save. Try again.", { tone: "error" });
      setEnabled(initial.enabled);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-[8px] bg-[var(--bg-primary)] px-4 py-3.5 shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={`${id}-on`} className="text-[14px] font-medium">
            Approve requests automatically
          </label>
          <p className="mt-0.5 max-w-[60ch] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Requests that don’t use a Discord server become workspaces straight away, with the
            default limits, up to a number per person. Anything beyond that, and every Discord
            server request, still waits for review.
          </p>
        </div>
        <Switch
          id={`${id}-on`}
          checked={enabled}
          disabled={saving || !canWrite}
          onCheckedChange={(next) => {
            setEnabled(next);
            if (valid) void save({ enabled: next, maxPerPerson: cap });
          }}
        />
      </div>
      {enabled ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && dirty) void save();
          }}
        >
          <div>
            <label htmlFor={`${id}-max`} className="mb-1 block text-[13px] font-medium">
              Workspaces per person
            </label>
            <Input
              id={`${id}-max`}
              type="number"
              min={1}
              max={20}
              inputMode="numeric"
              value={max}
              onChange={(e) => setMax(e.target.value)}
              aria-invalid={!valid || undefined}
              className="w-[96px] tabular-nums"
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            loading={saving}
            disabled={!valid || !dirty || !canWrite}
          >
            Save
          </Button>
          {!valid ? (
            <p className="w-full text-[12px] text-[var(--danger-text)]">
              Use a number from 1 to 20.
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
