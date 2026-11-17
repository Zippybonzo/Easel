"use client";

import { formatBytes, uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { AlertCircle, Link2, Upload } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import type { FilePanelProps } from "@blocknote/react";
import { useBlockNoteEditor } from "@blocknote/react";
import { type FC, useCallback, useRef, useState } from "react";
import { embedHeight, embedSource, providerOf } from "./embed-url";

const NOUN: Record<string, { bare: string; one: string }> = {
  image: { bare: "image", one: "an image" },
  video: { bare: "video", one: "a video" },
  audio: { bare: "audio", one: "an audio file" },
  file: { bare: "file", one: "a file" },
  pdf: { bare: "PDF", one: "a PDF" },
};

const TABS = [
  { id: "upload", label: "Upload" },
  { id: "embed", label: "Embed link" },
] as const;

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

    const noun = NOUN[block.type] ?? NOUN.file!;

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
      <div className="easel-popper w-[420px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[8px] bg-[var(--bg-primary)] shadow-[var(--shadow-popover)]">
        <div
          className="flex items-center gap-1 border-[var(--border)] border-b p-1"
          role="tablist"
          aria-label={`Add ${noun.one}`}
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-7 rounded-[6px] px-2 text-[14px] transition-colors ${
                tab === t.id
                  ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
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
              aria-busy={!!progress || undefined}
              className={`flex w-full flex-col items-center gap-1.5 rounded-[6px] border border-dashed px-4 py-7 text-[14px] transition-colors [&>*]:pointer-events-none ${
                dragging
                  ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                  : "border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
              } ${progress ? "cursor-default opacity-70" : "cursor-pointer"}`}
            >
              <Upload size={16} className="text-[var(--text-tertiary)]" />
              <span className="max-w-full truncate text-[var(--text-primary)]">
                {progress ? progress.name : `Drop ${noun.one} here, or click to browse`}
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
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={`Paste a link to ${noun.one}`}
              aria-label={`Link to ${noun.one}`}
            />
            <Button type="submit" variant="primary" size="sm" disabled={!url.trim()}>
              <Link2 size={14} />
              Embed {noun.bare}
            </Button>
          </form>
        )}

        {error ? (
          <div
            className="flex items-start gap-2 border-[var(--border)] border-t px-3 py-2 text-[13px] text-[var(--danger)]"
            role="alert"
          >
            <AlertCircle size={14} className="mt-[2px] shrink-0" />
            <span className="min-w-0 [text-wrap:pretty]">{error}</span>
          </div>
        ) : null}
      </div>
    );
  };
}
