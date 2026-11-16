"use client";

import { cn } from "@/lib/cn";
import { uploadFile } from "@/lib/upload";
import { FileText, Loader2, X } from "@/ui/icons";
import { useCallback, useRef, useState } from "react";
import type { ChatAttachment } from "./parts";

/**
 * Files attached to a message to an agent: picked, pasted or dropped into the prompt, uploaded
 * through the normal file pipeline (so quotas and access apply), and shown as a strip of
 * thumbnails and file chips above the prompt and under the message once sent.
 */

export const MAX_CHAT_ATTACHMENTS = 6;

const isImage = (mime: string) => /^image\/(png|jpe?g|webp|gif)$/i.test(mime);

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** One file: a thumbnail for a picture, a chip with its name and size for anything else. */
export function AttachmentTile({
  file,
  pending,
  onRemove,
}: {
  file: ChatAttachment;
  pending?: boolean;
  onRemove?: () => void;
}) {
  const url = file.fileId ? `/api/files/${file.fileId}` : null;
  return (
    <span
      className={cn(
        "group/att relative inline-flex shrink-0 items-center overflow-hidden rounded-[10px] bg-[var(--bg-hover)] text-[12px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)]",
        isImage(file.mime) && url ? "h-14 w-14" : "h-9 max-w-[220px] gap-1.5 px-2.5",
      )}
      title={`${file.name} · ${sizeLabel(file.size)}`}
    >
      {isImage(file.mime) && url ? (
        <img
          src={url}
          alt={file.name}
          className="ai-attachment-image h-full w-full rounded-[10px] object-cover"
          draggable={false}
        />
      ) : (
        <>
          <FileText size={15} className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="min-w-0 truncate text-[var(--text-primary)]">{file.name}</span>
          <span className="shrink-0 text-[var(--text-tertiary)]">{sizeLabel(file.size)}</span>
        </>
      )}
      {pending ? (
        <span className="absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--bg-primary)_55%,transparent)]">
          <Loader2 size={15} className="easel-spin text-[var(--text-secondary)]" />
        </span>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${file.name}`}
          onClick={onRemove}
          className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-primary)] text-[var(--text-secondary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity group-hover/att:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <X size={12} />
        </button>
      ) : null}
    </span>
  );
}

type Pending = ChatAttachment & { key: string; uploading: boolean };

/** The composer's side of attaching: what is attached, and adding and removing files. */
export function useChatAttachments(onError: (message: string) => void) {
  const [files, setFiles] = useState<Pending[]>([]);
  const counter = useRef(0);

  const add = useCallback(
    (list: FileList | File[]) => {
      const incoming = [...list];
      setFiles((current) => {
        const room = MAX_CHAT_ATTACHMENTS - current.length;
        if (room <= 0) {
          onError(`At most ${MAX_CHAT_ATTACHMENTS} files per message.`);
          return current;
        }
        const taken = incoming.slice(0, room);
        if (incoming.length > room) onError(`At most ${MAX_CHAT_ATTACHMENTS} files per message.`);
        const added: Pending[] = taken.map((file) => ({
          key: `f${++counter.current}`,
          fileId: "",
          name: file.name || "Pasted file",
          mime: file.type || "application/octet-stream",
          size: file.size,
          uploading: true,
        }));
        added.forEach((entry, i) => {
          uploadFile(taken[i]!)
            .then((fileId) =>
              setFiles((now) =>
                now.map((f) => (f.key === entry.key ? { ...f, fileId, uploading: false } : f)),
              ),
            )
            .catch((error: Error) => {
              setFiles((now) => now.filter((f) => f.key !== entry.key));
              onError(error.message || `“${entry.name}” couldn’t be uploaded.`);
            });
        });
        return [...current, ...added];
      });
    },
    [onError],
  );

  const remove = useCallback(
    (key: string) => setFiles((now) => now.filter((f) => f.key !== key)),
    [],
  );
  const clear = useCallback(() => setFiles([]), []);
  const uploading = files.some((f) => f.uploading);
  const ready: ChatAttachment[] = files
    .filter((f) => !f.uploading && f.fileId)
    .map(({ fileId, name, mime, size }) => ({ fileId, name, mime, size }));

  return { files, add, remove, clear, uploading, ready };
}
