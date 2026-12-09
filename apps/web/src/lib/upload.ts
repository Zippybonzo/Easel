import { apiPost, workspaceHeaders } from "./fetcher";

/** Not cancellable while it runs; uploadFile checks the signal as soon as it returns. */
export async function hashFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type UploadProgress = (loaded: number, total: number) => void;

/** "preparing" while the file is hashed, "uploading" while its bytes are sent. */
export type UploadPhase = "preparing" | "uploading";

export type UploadOptions = {
  onProgress?: UploadProgress;
  teamspaceId?: string | null;
  /** Aborting cancels the transfer and rejects with an AbortError. */
  signal?: AbortSignal;
  onPhase?: (phase: UploadPhase) => void;
};

export async function uploadFile(file: File, options: UploadOptions = {}): Promise<string> {
  options.signal?.throwIfAborted();
  options.onPhase?.("preparing");
  const sha256 = await hashFile(file);
  options.signal?.throwIfAborted();
  const mime = file.type || "application/octet-stream";
  const presigned = await apiPost<{
    fileId: string;
    url?: string;
    headers?: Record<string, string>;
    deduped: boolean;
  }>("/api/files/presign", {
    name: file.name,
    mime,
    size: file.size,
    sha256,
    teamspaceId: options.teamspaceId ?? null,
  });

  if (presigned.deduped) return presigned.fileId;

  options.signal?.throwIfAborted();
  options.onPhase?.("uploading");
  const { onProgress, signal } = options;
  const viaWorker = () =>
    putWithProgress(
      `/api/files/${presigned.fileId}/upload`,
      file,
      { ...workspaceHeaders(), "content-type": mime },
      onProgress,
      signal,
    );
  if (presigned.url) {
    // A bucket with no CORS rule for this origin refuses the direct PUT; the Worker can
    // still take the file. A cancelled or stalled PUT is not retried through the Worker.
    await putWithProgress(presigned.url, file, presigned.headers ?? {}, onProgress, signal).catch(
      (err: unknown) => {
        if (signal?.aborted || isStalled(err)) throw err;
        return viaWorker();
      },
    );
  } else {
    await viaWorker();
  }

  const { status } = await apiPost<{ status: string }>(`/api/files/${presigned.fileId}/complete`);
  if (status !== "ready") throw new Error("That upload failed. Try again.");
  return presigned.fileId;
}

/**
 * A transfer is cut off after this long with no bytes sent. It is an idle limit, not a limit on
 * the whole transfer, so a large file on a slow line is fine as long as it keeps moving.
 */
const STALL_MS = 60_000;

const STALL_MESSAGE = "Upload stalled. Check your connection and try again.";
const isStalled = (err: unknown) => err instanceof Error && err.message === STALL_MESSAGE;

function putWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress?: UploadProgress,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Upload cancelled", "AbortError"));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    let stalled = false;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const armStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, STALL_MS);
    };
    xhr.upload.onprogress = (e) => {
      armStall();
      if (e.lengthComputable) onProgress?.(e.loaded, e.total);
    };
    const onCancel = () => xhr.abort();
    const settle = () => {
      clearTimeout(stallTimer);
      signal?.removeEventListener("abort", onCancel);
    };
    signal?.addEventListener("abort", onCancel, { once: true });
    xhr.onload = () => {
      settle();
      if (xhr.status < 300) return resolve();
      let message = `Upload failed (${xhr.status})`;
      try {
        message = JSON.parse(xhr.responseText).error?.message ?? message;
      } catch {}
      reject(new Error(message));
    };
    xhr.onerror = () => {
      settle();
      reject(new Error("Upload failed"));
    };
    xhr.onabort = () => {
      settle();
      if (stalled) return reject(new Error(STALL_MESSAGE));
      reject(new DOMException("Upload cancelled", "AbortError"));
    };
    armStall();
    xhr.send(file);
  });
}

export const fileSrc = (fileId: string, variant?: string) =>
  `/api/files/${fileId}${variant ? `?v=${variant}` : ""}`;

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
