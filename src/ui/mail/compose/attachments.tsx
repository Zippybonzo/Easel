"use client";

import { cn } from "@/lib/cn";
import type { MailAttachmentRef } from "@/lib/mail/types";
import { formatBytes, uploadFile } from "@/lib/upload";
import { AlertCircle, File as FileIcon, FileText, Image as ImageIcon, X } from "@/ui/icons";
import { useCallback, useRef, useState } from "react";

/** Mirrors the server's limit (src/server/mail/attachments.ts): what Gmail and Email Service carry. */
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_FILES = 20;

export type ComposeAttachment = MailAttachmentRef & {
  /** Stable while uploading, before there is a file id. */
  key: string;
  /** 0–1 while uploading; undefined once done. */
  progress?: number;
  error?: string;
};

const done = (a: ComposeAttachment): a is ComposeAttachment & { fileId: string } =>
  !!a.fileId && a.progress === undefined && !a.error;

/** The attachments a compose window carries: upload as they're added, report as they finish. */
export function useComposeAttachments(
  initial: MailAttachmentRef[] | undefined,
  onSettled: (list: MailAttachmentRef[]) => void,
  onError: (message: string) => void,
) {
  const [items, setItems] = useState<ComposeAttachment[]>(() =>
    (initial ?? []).map((a) => ({ ...a, key: a.fileId })),
  );
  const ref = useRef(items);
  ref.current = items;
  const settled = useRef(onSettled);
  settled.current = onSettled;

  const commit = useCallback((next: ComposeAttachment[]) => {
    ref.current = next;
    setItems(next);
    if (next.every((a) => a.progress === undefined))
      settled.current(
        next.filter(done).map(({ fileId, name, size, type }) => ({ fileId, name, size, type })),
      );
  }, []);

  const patch = useCallback(
    (key: string, change: Partial<ComposeAttachment>) =>
      commit(ref.current.map((a) => (a.key === key ? { ...a, ...change } : a))),
    [commit],
  );

  const add = useCallback(
    (files: File[]) => {
      let total = ref.current.reduce((n, a) => n + (a.error ? 0 : a.size), 0);
      const room = MAX_FILES - ref.current.length;
      if (files.length > room) onError(`Attach up to ${MAX_FILES} files to one message.`);
      const accepted: { file: File; item: ComposeAttachment }[] = [];
      for (const file of files.slice(0, Math.max(0, room))) {
        if (total + file.size > MAX_TOTAL_BYTES) {
          onError(`“${file.name}” would take this message past ${formatBytes(MAX_TOTAL_BYTES)}.`);
          continue;
        }
        total += file.size;
        accepted.push({
          file,
          item: {
            key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            fileId: "",
            name: file.name || "attachment",
            size: file.size,
            type: file.type || "application/octet-stream",
            progress: 0,
          },
        });
      }
      if (!accepted.length) return;
      commit([...ref.current, ...accepted.map((a) => a.item)]);
      for (const { file, item } of accepted)
        uploadFile(file, {
          onProgress: (loaded, size) => patch(item.key, { progress: size ? loaded / size : 0 }),
        })
          .then((fileId) => patch(item.key, { fileId, progress: undefined }))
          .catch((e) =>
            patch(item.key, {
              progress: undefined,
              error: e instanceof Error ? e.message : "Upload failed",
            }),
          );
    },
    [commit, patch, onError],
  );

  const remove = useCallback(
    (key: string) => commit(ref.current.filter((a) => a.key !== key)),
    [commit],
  );

  const uploading = items.some((a) => a.progress !== undefined);
  const ready = items.filter(done).map(({ fileId, name, size, type }) => ({
    fileId,
    name,
    size,
    type,
  }));
  return { items, add, remove, uploading, ready };
}

const iconFor = (type: string) =>
  type.startsWith("image/") ? ImageIcon : /pdf|text|word|document/.test(type) ? FileText : FileIcon;

/** The chips above the footer: name, size, upload progress, remove. */
export function AttachmentStrip({
  items,
  onRemove,
}: {
  items: ComposeAttachment[];
  onRemove: (key: string) => void;
}) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5 px-4 pb-2" aria-label="Attachments">
      {items.map((a) => {
        const Icon = a.error ? AlertCircle : iconFor(a.type);
        const uploading = a.progress !== undefined;
        return (
          <li
            key={a.key}
            title={a.error ? `${a.name}: ${a.error}` : a.name}
            className={cn(
              "group/att relative flex h-[30px] max-w-[240px] items-center gap-1.5 overflow-hidden rounded-[6px] border pl-2 pr-1 text-[13px]",
              a.error
                ? "border-[var(--danger-text)]/30 text-[var(--danger-text)]"
                : "border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]",
            )}
          >
            {uploading ? (
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 bg-[var(--accent-bg)] transition-[width] duration-200"
                style={{ width: `${Math.round((a.progress ?? 0) * 100)}%` }}
              />
            ) : null}
            <Icon size={14} className="relative shrink-0 text-[var(--text-secondary)]" />
            <span className="relative min-w-0 truncate">{a.name}</span>
            <span className="relative shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {uploading
                ? `${Math.round((a.progress ?? 0) * 100)}%`
                : a.error
                  ? "Failed"
                  : formatBytes(a.size)}
            </span>
            <button
              type="button"
              aria-label={`Remove ${a.name}`}
              className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-60 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] hover:opacity-100 focus-visible:opacity-100 group-hover/att:opacity-100"
              onClick={() => onRemove(a.key)}
            >
              <X size={12} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Files that belong in the chip strip rather than the body: anything that isn't an image. */
export const filesForStrip = (files: FileList | File[] | null | undefined): File[] =>
  Array.from(files ?? []).filter((f) => !f.type.startsWith("image/"));
