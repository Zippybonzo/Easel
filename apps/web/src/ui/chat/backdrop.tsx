"use client";

import {
  BACKGROUND_BLUR_MAX,
  BACKGROUND_DIM_MAX,
  BACKGROUND_DIM_MIN,
  BACKGROUND_MAX_BYTES,
  BACKGROUND_PRESETS,
  type ChatBackground,
  paintBackground,
  sameBackground,
} from "@/lib/chat/background";
import type { ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, apiPatch } from "@/lib/fetcher";
import { PROFILE_IMAGE_TYPES } from "@/lib/profile";
import { uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Check, ImagePlus, X } from "@/ui/icons";
import { Slider } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";
import { useChat } from "./store";

/** A picture of your own is served to you alone, by the ordinary file route. */
const fileSrc = (fileId: string) => `/api/files/${fileId}`;

/** The picture a backdrop shows: a file already uploaded, or one just chosen and not yet sent. */
type Draft = { background: ChatBackground | null; local: { file: File; url: string } | null };

/**
 * A conversation's backdrop: the layers that sit behind the messages. Presets and colours are
 * translucent over the page colour; a picture gets the page colour laid over it, so text stays
 * readable in light, dark and any custom theme.
 */
export function ChatBackdrop({
  background,
  localUrl,
  preview,
}: {
  background: ChatBackground | null;
  /** A picture picked but not uploaded yet. */
  localUrl?: string | null;
  preview?: boolean;
}) {
  if (!background) return null;
  const url = background.kind === "image" ? (localUrl ?? fileSrc(background.fileId)) : null;
  const paint = paintBackground(background, url);
  return (
    <div className={cn("easel-chat-bg", preview && "is-preview")} aria-hidden>
      <div
        className={cn(
          "easel-chat-bg-layer",
          paint.drift && "is-drift",
          background.kind === "image" && "is-image",
        )}
        style={paint.style}
      />
      {paint.dim !== null ? (
        <div className="easel-chat-bg-scrim" style={{ opacity: paint.dim / 100 }} />
      ) : null}
    </div>
  );
}

const COLOURS = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
];

export function BackgroundDialog({
  open,
  onOpenChange,
  room,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: ChatRoomSummary;
  onChanged: (background: ChatBackground | null) => void;
}) {
  const chat = useChat();
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft>({ background: room.background, local: null });
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({ background: room.background, local: null });
  }, [open]);
  useEffect(
    () => () => (draft.local ? URL.revokeObjectURL(draft.local.url) : undefined),
    [draft.local],
  );

  const bg = draft.background;
  const dirty = !!draft.local || !sameBackground(bg, room.background);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!(PROFILE_IMAGE_TYPES as readonly string[]).includes(file.type))
      return void toast("Use a PNG, JPEG, WebP or GIF", { tone: "error" });
    if (file.size > BACKGROUND_MAX_BYTES)
      return void toast(`Pick a picture under ${BACKGROUND_MAX_BYTES / 1024 / 1024} MB`, {
        tone: "error",
      });
    setDraft({
      // The id is filled in on save; until then the local copy is what's drawn.
      background: { kind: "image", fileId: "pending", blur: 0, dim: 55 },
      local: { file, url: URL.createObjectURL(file) },
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      let next = draft.background;
      if (draft.local && next?.kind === "image") {
        const fileId = await uploadFile(draft.local.file);
        next = { ...next, fileId };
      }
      await apiPatch(`/api/chat/rooms/${room.id}/prefs`, { background: next });
      chat.patchRoom(room.id, { background: next });
      onChanged(next);
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof ApiError || e instanceof Error ? e.message : "Couldn’t save that", {
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const set = (background: ChatBackground | null) => setDraft({ background, local: null });
  const image = bg?.kind === "image" ? bg : null;
  const hex = bg?.kind === "color" ? bg.color : "#3b82f6";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title="Chat background"
          description="Only you see it, and only in this conversation."
        />
        <DialogBody className="flex flex-col gap-4">
          <div className="easel-bg-preview" aria-label="Preview">
            <ChatBackdrop background={bg} localUrl={draft.local?.url} preview />
            <div className="easel-bg-preview-msgs">
              {[
                ["38%", "72%"],
                ["52%", "46%"],
              ].map(([a, b], i) => (
                <div key={i} className="easel-bg-preview-msg">
                  <span
                    className="h-7 w-7 shrink-0 rounded-full"
                    style={{
                      background: i ? "var(--accent)" : "var(--text-tertiary)",
                      opacity: 0.55,
                    }}
                  />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="easel-bg-preview-bar" style={{ width: a }} />
                    <div className="easel-bg-preview-bar" style={{ width: b, opacity: 0.7 }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="easel-bg-grid" role="radiogroup" aria-label="Backgrounds">
            <button
              type="button"
              role="radio"
              aria-checked={!bg}
              className={cn("easel-bg-tile", !bg && "is-active")}
              onClick={() => set(null)}
            >
              <span>None</span>
            </button>
            {BACKGROUND_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={bg?.kind === "preset" && bg.id === p.id}
                className={cn(
                  "easel-bg-tile",
                  bg?.kind === "preset" && bg.id === p.id && "is-active",
                )}
                style={paintBackground({ kind: "preset", id: p.id }).style}
                onClick={() => set({ kind: "preset", id: p.id })}
              >
                <span>{p.name}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Colour</span>
            <div className="flex flex-wrap items-center gap-2">
              {COLOURS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  aria-pressed={bg?.kind === "color" && bg.color === c}
                  className={cn(
                    "easel-bg-dot",
                    bg?.kind === "color" && bg.color === c && "is-active",
                  )}
                  style={{ background: c }}
                  onClick={() => set({ kind: "color", color: c })}
                />
              ))}
              <label className="easel-bg-dot is-custom" title="Pick any colour">
                <input
                  type="color"
                  value={hex}
                  onChange={(e) => set({ kind: "color", color: e.target.value.toLowerCase() })}
                  aria-label="Custom colour"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Your own picture</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="md" onClick={() => input.current?.click()}>
                <ImagePlus size={15} /> {image ? "Choose another" : "Upload a picture"}
              </Button>
              {image ? (
                <Button variant="subtle" size="md" onClick={() => set(null)}>
                  <X size={14} /> Remove
                </Button>
              ) : null}
              <input
                ref={input}
                type="file"
                accept={PROFILE_IMAGE_TYPES.join(",")}
                className="hidden"
                onChange={(e) => {
                  pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
            {image ? (
              <div className="grid grid-cols-[72px_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
                <span className="text-[var(--text-secondary)]">Blur</span>
                <Slider
                  value={image.blur}
                  min={0}
                  max={BACKGROUND_BLUR_MAX}
                  onValueChange={(blur) =>
                    setDraft((d) => ({ ...d, background: { ...image, blur } }))
                  }
                />
                <span className="text-[var(--text-secondary)]">Fade</span>
                <Slider
                  value={image.dim}
                  min={BACKGROUND_DIM_MIN}
                  max={BACKGROUND_DIM_MAX}
                  onValueChange={(dim) =>
                    setDraft((d) => ({ ...d, background: { ...image, dim } }))
                  }
                />
              </div>
            ) : (
              <span className="text-[12px] text-[var(--text-tertiary)]">
                PNG, JPEG, WebP or GIF up to {BACKGROUND_MAX_BYTES / 1024 / 1024} MB. It counts
                toward your workspace’s storage.
              </span>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!dirty}>
            <Check size={14} /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
