import { apiPost, workspaceHeaders } from "./fetcher";

export async function hashFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type UploadProgress = (loaded: number, total: number) => void;

export async function uploadFile(
  file: File,
  options: { onProgress?: UploadProgress; teamspaceId?: string | null } = {},
): Promise<string> {
  const sha256 = await hashFile(file);
  const presigned = await apiPost<{
    fileId: string;
    url?: string;
    headers?: Record<string, string>;
    deduped: boolean;
  }>("/api/files/presign", {
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    sha256,
    teamspaceId: options.teamspaceId ?? null,
  });

  if (presigned.deduped) return presigned.fileId;

  if (presigned.url) {
    await putWithProgress(presigned.url, file, presigned.headers ?? {}, options.onProgress);
  } else {
    await fetch(`/api/files/${presigned.fileId}/upload`, {
      method: "PUT",
      headers: { ...workspaceHeaders(), "content-type": file.type || "application/octet-stream" },
      body: file,
    });
  }

  await apiPost(`/api/files/${presigned.fileId}/complete`);
  return presigned.fileId;
}

function putWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress?: UploadProgress,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded, e.total);
    };
    xhr.onload = () =>
      xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`));
    xhr.onerror = () => reject(new Error("Upload failed"));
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
