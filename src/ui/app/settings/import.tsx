"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, workspaceHeaders } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Loader2, Upload } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsSection } from "./primitives";

/** Radix shows the placeholder for an empty value, so "no teamspace" needs a value of its own. */
const PRIVATE = "private";

export function ImportSettings({ teamspaces }: { teamspaces: { id: string; name: string }[] }) {
  const { toast } = useToast();
  const [target, setTarget] = useState(teamspaces[0]?.id ?? "");
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pollAttempt, setPollAttempt] = useState(0);

  useEffect(() => {
    if (!jobId) return;
    let stopped = false;
    let inFlight = false;
    let failures = 0;
    setPollError(null);
    const stop = () => {
      stopped = true;
      clearInterval(timer);
    };
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await apiGet<{ job: any }>(`/api/import/notion?id=${jobId}`);
        if (stopped) return;
        failures = 0;
        setJob(res.job);
        if (res.job?.status === "done" || res.job?.status === "failed") {
          stop();
          window.dispatchEvent(new Event("easel:sidebar-refresh"));
          if (res.job.status === "done") toast(`Imported ${res.job.progress} pages`);
        }
      } catch (error) {
        if (stopped) return;
        failures++;
        const terminal = error instanceof ApiError && [401, 403, 404].includes(error.status);
        if (terminal || failures >= 3) {
          stop();
          setPollError(
            terminal
              ? "This import could not be found. It may have been removed."
              : "Lost track of the import. It may still be running in the background.",
          );
        }
      } finally {
        inFlight = false;
      }
    }, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [jobId, pollAttempt, toast]);

  return (
    <SettingsSection
      title="Import"
      description="A Notion export (.zip of Markdown and CSV), or a single Markdown, CSV or HTML file. Folders become nested pages and CSVs become databases."
    >
      <SettingsRow
        label="Import into"
        description={
          target
            ? "Everyone with access to this teamspace can see the imported pages."
            : "Only you can see the imported pages until you share or move them."
        }
        control={
          <Select
            value={target || PRIVATE}
            onValueChange={(v) => setTarget(v === PRIVATE ? "" : v)}
            options={[
              { value: PRIVATE, label: "Private pages" },
              ...teamspaces.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
        }
      />

      <label
        aria-busy={uploading || undefined}
        className={cn(
          "easel-hover mt-2 flex flex-col items-center gap-1.5 rounded-[12px] border border-dashed border-[var(--border-strong)] px-6 py-10 text-center focus-within:shadow-[var(--shadow-focus)]",
          uploading ? "cursor-progress" : "cursor-pointer hover:bg-[var(--bg-hover)]",
        )}
      >
        <span className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-[12px] bg-[var(--bg-hover)] text-[var(--text-tertiary)]">
          {uploading ? (
            <Loader2 size={16} className="easel-spin" aria-hidden />
          ) : (
            <Upload size={16} aria-hidden />
          )}
        </span>
        <span className="text-[14px] font-medium text-[var(--text-secondary)]">
          {uploading ? "Uploading…" : "Choose a file to import"}
        </span>
        <span className="text-[12px] text-[var(--text-tertiary)]">
          .zip, .md, .csv, .html or .txt
        </span>
        <input
          type="file"
          className="sr-only"
          disabled={uploading}
          accept=".zip,.md,.csv,.html,.txt"
          onChange={async (e) => {
            const input = e.currentTarget;
            const file = input.files?.[0];
            if (!file) return;
            setUploading(true);
            try {
              const form = new FormData();
              form.append("file", file);
              form.append("parentType", target ? "teamspace" : "workspace_private");
              if (target) form.append("parentId", target);
              const res = await fetch("/api/import/notion", {
                method: "POST",
                body: form,
                headers: workspaceHeaders(),
              });
              const data = (await res.json().catch(() => null)) as {
                importJobId?: string;
                error?: { message?: string };
              } | null;
              if (!res.ok || !data?.importJobId)
                throw new Error(data?.error?.message || "Could not start the import");
              setJobId(data.importJobId);
              toast("Import started");
            } catch (error) {
              toast(error instanceof Error ? error.message : "Could not start the import", {
                tone: "error",
              });
            } finally {
              setUploading(false);
              input.value = "";
            }
          }}
        />
      </label>

      {pollError ? (
        <div
          role="alert"
          className="mt-4 flex items-center gap-3 rounded-[8px] border border-[var(--border)] px-3 py-2.5 text-[14px] text-[var(--text-secondary)]"
        >
          <p className="min-w-0 flex-1 [text-wrap:pretty]">{pollError}</p>
          <Button size="sm" variant="outline" onClick={() => setPollAttempt((n) => n + 1)}>
            Check again
          </Button>
        </div>
      ) : null}

      {job ? (
        <div
          role="status"
          className="mt-4 rounded-[8px] border border-[var(--border)] px-3 py-2.5 text-[14px]"
        >
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <span className="font-medium capitalize">{job.status}</span>
            <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
              {job.total ? `${job.progress} of ${job.total}` : `${job.progress}`}
            </span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-200",
                job.status === "failed" ? "bg-[var(--danger)]" : "bg-[var(--accent)]",
              )}
              style={{
                width: `${job.total ? Math.min(100, (Number(job.progress) / Number(job.total)) * 100) : 10}%`,
              }}
            />
          </div>
          {job.message ? (
            <p className="mt-2 text-[12px] text-[var(--text-secondary)] [text-wrap:pretty]">
              {job.message}
            </p>
          ) : null}
        </div>
      ) : null}
    </SettingsSection>
  );
}
