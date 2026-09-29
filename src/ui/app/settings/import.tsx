"use client";

import { apiGet, workspaceHeaders } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Loader2, Upload } from "lucide-react";
import { useEffect, useState } from "react";

export function ImportSettings({ teamspaces }: { teamspaces: { id: string; name: string }[] }) {
  const { toast } = useToast();
  const [target, setTarget] = useState(teamspaces[0]?.id ?? "");
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<any>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!jobId) return;
    const timer = setInterval(async () => {
      const res = await apiGet<{ job: any }>(`/api/import/notion?id=${jobId}`);
      setJob(res.job);
      if (res.job?.status === "done" || res.job?.status === "failed") {
        clearInterval(timer);
        window.dispatchEvent(new Event("easel:sidebar-refresh"));
        if (res.job.status === "done") toast(`Imported ${res.job.progress} pages`);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [jobId, toast]);

  return (
    <div>
      <h1 className="mb-2 text-[24px] font-bold">Import</h1>
      <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
        Import a Notion export (.zip of Markdown and CSV), or a single Markdown, CSV or HTML file.
        Folder structure becomes the page hierarchy and CSVs become databases.
      </p>

      <div className="mb-4 flex items-center gap-2">
        <Select
          className="border border-[var(--border-strong)]"
          value={target}
          onValueChange={setTarget}
          placeholder="Import into"
          options={[
            { value: "", label: "Private pages" },
            ...teamspaces.map((t) => ({ value: t.id, label: t.name })),
          ]}
        />
      </div>

      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-[8px] border border-dashed border-[var(--border-strong)] px-6 py-12 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
        {uploading ? <Loader2 size={20} className="animate-spin" /> : <Upload size={20} />}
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
              const data = (await res.json()) as { importJobId: string };
              setJobId(data.importJobId);
              toast("Import started");
            } finally {
              setUploading(false);
            }
          }}
        />
      </label>

      {job ? (
        <div className="mt-4 rounded-[6px] border border-[var(--border)] p-3 text-[14px]">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-medium capitalize">{job.status}</span>
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {job.progress} / {job.total || "?"}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-hover)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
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
    </div>
  );
}
