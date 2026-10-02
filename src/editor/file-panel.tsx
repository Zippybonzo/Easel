"use client";

import { formatBytes, uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { AlertCircle, Link2, Upload } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import type { FilePanelProps } from "@blocknote/react";
import { useBlockNoteEditor } from "@blocknote/react";
import { type FC, useCallback, useRef, useState } from "react";
import { embedHeight, embedSource, providerOf } from "./embed-url";

const TAB_LABEL: Record<string, string> = {
  image: "image",
  video: "video",
  audio: "audio",
  file: "file",
  pdf: "PDF",
};

function asEmbed(blockType: string, url: string) {
  if (blockType !== "video" && blockType !== "audio") return null;
  const provider = providerOf(url);
  if (!provider || !embedSource(url)) return null;
  return { type: "embed", props: { url, provider, height: embedHeight(url, provider) } };
}

function acceptFor(editor: any, blockType: string): string {
  const spec = editor.schema.blockSpecs[blockType];
  const accept = spec?.implementation?.meta?.fileBlockAccept as string[] | undefined;
  return accept?.length ? accept.join(",") : "*/*";
}

/**
 * BlockNote's stock panel renders a bare `<input type="file">`, which shows the
 * browser's own "Choose File / no file selected" chrome and ignores the app's design
 * tokens. This replaces it with a real drop target that also reports progress.
 */
export function createFilePanel(options: { teamspaceId?: string | null }): FC<FilePanelProps> {
  return function EaselFilePanel({ block }: FilePanelProps) {
    const editor = useBlockNoteEditor() as any;
    const [tab, setTab] = useState<"upload" | "embed">("upload");
    const [url, setUrl] = useState("");
    const [dragging, setDragging] = useState(false);
    const [progress, setProgress] = useState<{
      name: string;
      loaded: number;
      total: number;
    } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const noun = TAB_LABEL[block.type] ?? "file";

    const submit = useCallback(
      async (file: File) => {
        setError(null);
        setProgress({ name: file.name, loaded: 0, total: file.size });
        try {
          const fileId = await uploadFile(file, {
            teamspaceId: options.teamspaceId ?? null,
            onProgress: (loaded, total) => setProgress({ name: file.name, loaded, total }),
          });
          editor.updateBlock(block, { props: { name: file.name, url: `/api/files/${fileId}` } });
          editor.filePanel?.closeMenu();
        } catch (e) {
          setError(e instanceof Error ? e.message : "That upload failed. Try again.");
        } finally {
          setProgress(null);
        }
      },
      [block, editor],
    );

    const accept = acceptFor(editor, block.type);
    const pct = progress?.total ? Math.round((progress.loaded / progress.total) * 100) : 0;

    return (
      <div className="w-[420px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[var(--shadow-popover)]">
        <div className="flex items-center gap-1 border-[var(--border)] border-b px-2 py-1.5">
          {(["upload", "embed"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`h-6 rounded-[var(--radius-sm)] px-2 text-[13px] capitalize transition-colors ${
                tab === t
                  ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === "upload" ? (
          <div className="p-3">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void submit(file);
              }}
              disabled={!!progress}
              className={`flex w-full flex-col items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed px-4 py-7 text-[13px] transition-colors ${
                dragging
                  ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                  : "border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
              } ${progress ? "cursor-default opacity-70" : "cursor-pointer"}`}
            >
              <Upload size={18} className="text-[var(--text-tertiary)]" />
              <span className="text-[var(--text-primary)]">
                {progress ? progress.name : `Drop a ${noun} here, or click to browse`}
              </span>
              {progress ? (
                <span className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
                  {formatBytes(progress.loaded)} of {formatBytes(progress.total)}
                </span>
              ) : (
                <span className="text-[12px] text-[var(--text-tertiary)]">
                  You can also paste one straight into the page.
                </span>
              )}
            </button>

            {progress ? (
              <div
                className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--bg-hover)]"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Uploading ${progress.name}`}
              >
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width]"
                  style={{ width: `${pct}%` }}
                />
              </div>
            ) : null}

            <input
              ref={inputRef}
              type="file"
              accept={accept}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void submit(file);
              }}
            />
          </div>
        ) : (
          <form
            className="flex flex-col gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const value = url.trim();
              if (!value) return;
              const embed = asEmbed(block.type, value);
              if (embed) editor.replaceBlocks([block.id], [embed]);
              else editor.updateBlock(block, { props: { url: value } });
              editor.filePanel?.closeMenu();
            }}
          >
            <Input
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={`Paste a ${noun} link…`}
            />
            <Button type="submit" variant="primary" size="sm" disabled={!url.trim()}>
              <Link2 size={14} />
              Embed {noun}
            </Button>
          </form>
        )}

        {error ? (
          <div className="flex items-start gap-1.5 border-[var(--border)] border-t px-3 py-2 text-[12px] text-[var(--danger)]">
            <AlertCircle size={13} className="mt-[1px] shrink-0" />
            {error}
          </div>
        ) : null}
      </div>
    );
  };
}
