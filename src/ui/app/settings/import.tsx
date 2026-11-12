"use client";

import { ApiError, apiGet, workspaceHeaders } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Loader2, Upload } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsSection } from "./primitives";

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
        control={
          <Select
            value={target}
            onValueChange={setTarget}
            placeholder="Import into"
            options={[
              { value: "", label: "Private pages" },
              ...teamspaces.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
        }
      />

      <label className="easel-hover mt-2 flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border border-dashed border-[var(--border-strong)] px-6 py-10 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
        {uploading ? <Loader2 size={20} className="easel-spin" /> : <Upload size={20} />}
        {uploading ? "Uploading…" : "Choose a file to import"}
        <input
          type="file"
          className="hidden"
          accept=".zip,.md,.csv,.html,.txt"
          onChange={async (e) => {
            const file = e.target.files?.[0];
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
            }
          }}
        />
      </label>

      {pollError ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-3 rounded-[8px] border border-[var(--border)] p-3 text-[14px] text-[var(--text-secondary)]"
        >
          <p className="min-w-0 flex-1">{pollError}</p>
          <Button size="sm" variant="subtle" onClick={() => setPollAttempt((n) => n + 1)}>
            Check again
          </Button>
        </div>
      ) : null}

      {job ? (
        <div className="mt-4 rounded-[8px] border border-[var(--border)] p-3 text-[14px]">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-medium capitalize">{job.status}</span>
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {job.progress} / {job.total || "?"}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-hover)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
              style={{
                width: `${job.total ? (Number(job.progress) / Number(job.total)) * 100 : 10}%`,
              }}
            />
          </div>
          {job.message ? (
            <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">{job.message}</p>
          ) : null}
        </div>
      ) : null}
    </SettingsSection>
  );
}
