"use client";

import { ApiError, apiDelete, workspaceHeaders } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { ImagePlus } from "@/ui/icons";
import { CropDialog } from "@/ui/profile/crop-dialog";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const SIZE = 256;

/**
 * A picture as a centred square, SIZE pixels across: WebP where the browser can write it, else
 * PNG. Done here so what is uploaded is small, and anything the server is sent is a picture it
 * made no decisions about.
 */
async function squareOf(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That file isn’t a picture Easel can read");
  });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    SIZE,
    SIZE,
  );
  bitmap.close();
  const as = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  const webp = await as("image/webp");
  const blob = webp?.type === "image/webp" ? webp : await as("image/png");
  if (!blob) throw new Error("Couldn’t prepare that picture");
  return blob;
}

/**
 * Your picture beside who you are. Without Discord you can upload one (click it, or Upload) and
 * remove it; with Discord it is Discord's.
 */
export function ProfilePicture({
  user,
  editable,
  children,
}: {
  user: { id: string; name: string; avatarUrl: string | null };
  editable: boolean;
  children: React.ReactNode;
}) {
  const [src, setSrc] = useState(user.avatarUrl);
  // Another copy of this screen (or the server, after a refresh) may know a newer picture.
  useEffect(() => setSrc(user.avatarUrl), [user.avatarUrl]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState<File | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const blob = await squareOf(file);
      const res = await fetch("/api/me/avatar", {
        method: "PUT",
        body: blob,
        headers: { "content-type": blob.type, ...workspaceHeaders() },
      });
      const data = (await res.json().catch(() => ({}))) as {
        avatarUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.avatarUrl)
        throw new Error(data.error?.message ?? "Couldn’t save that picture");
      setSrc(data.avatarUrl);
      toast("Picture updated", { tone: "success" });
      // The app's own copy of who you are (sidebar, chat, presence) comes from the server.
      router.refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn’t save that picture", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await apiDelete("/api/me/avatar");
      setSrc(null);
      router.refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t remove it", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const pick = () => input.current?.click();
  const face = <Avatar key={src ?? "none"} name={user.name} src={src} userId={user.id} size={48} />;

  return (
    <div className="flex items-center gap-3 py-3" data-settings-row>
      <CropDialog
        file={cropping}
        kind="avatar"
        onCancel={() => setCropping(null)}
        onDone={(cropped) => {
          setCropping(null);
          void upload(cropped);
        }}
      />
      {editable ? (
        <button
          type="button"
          className="group relative shrink-0 rounded-full"
          onClick={pick}
          disabled={busy}
          aria-label={src ? "Change your picture" : "Upload a picture"}
        >
          {face}
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            <ImagePlus size={16} />
          </span>
        </button>
      ) : (
        face
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {editable ? (
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={pick} loading={busy}>
            {src ? "Change" : "Upload picture"}
          </Button>
          {src ? (
            <Button variant="subtle" size="sm" onClick={() => void remove()} disabled={busy}>
              Remove
            </Button>
          ) : null}
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) setCropping(file);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
