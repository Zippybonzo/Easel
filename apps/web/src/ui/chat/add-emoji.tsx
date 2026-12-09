"use client";

import { cn } from "@/lib/cn";
import {
  type CustomEmoji,
  EMOJI_ACCEPT,
  EMOJI_NAME,
  addCustomEmoji,
  emojiFileProblem,
  suggestEmojiName,
  typedEmojiName,
} from "@/lib/custom-emoji";
import { ApiError } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Upload } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";
import { isComposingKey } from "./keys";

/**
 * Adds one of the workspace's own emoji without leaving chat: the same upload and checks as
 * Settings → Emoji (`@/lib/custom-emoji`), in a dialog opened from the emoji picker.
 */
export function AddEmojiDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (emoji: CustomEmoji) => void;
}) {
  const { toast } = useToast();
  const [file, setFile] = useState<{ file: File; preview: string } | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const added = useRef<CustomEmoji | null>(null);

  useEffect(() => () => (file ? URL.revokeObjectURL(file.preview) : undefined), [file]);
  useEffect(() => {
    if (open) return;
    setFile(null);
    setName("");
    setError(null);
  }, [open]);

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    const problem = emojiFileProblem(picked);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setFile({ file: picked, preview: URL.createObjectURL(picked) });
    setName((current) => current || suggestEmojiName(picked.name));
  };

  const save = async () => {
    if (!file || !EMOJI_NAME.test(name) || saving) return;
    setSaving(true);
    setError(null);
    try {
      const emoji = await addCustomEmoji(file.file, name);
      toast(`:${emoji.name}: added`);
      added.current = emoji;
      onOpenChange(false);
    } catch (e) {
      // A taken name comes back as "…is already taken": say it beside the name.
      setError(e instanceof ApiError ? e.message : "Couldn’t add the emoji");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        maxWidth={440}
        onCloseAutoFocus={(e) => {
          // Hand the new emoji over once the dialog has let go of focus, so putting it in at
          // the composer's caret can take focus back.
          const emoji = added.current;
          added.current = null;
          if (!emoji) return;
          e.preventDefault();
          onAdded?.(emoji);
        }}
      >
        <DialogHeader
          title="Add emoji"
          description="Everyone in the workspace can use it. Square images work best: PNG, GIF, JPG or WebP up to 1 MB."
        />
        <DialogBody className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              autoFocus
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pick(e.dataTransfer.files[0]);
              }}
              className={cn("easel-chat-emoji-drop", dragging && "is-over")}
              aria-label={file ? "Choose a different image" : "Choose an image"}
            >
              {file ? (
                <img src={file.preview} alt="" className="h-8 w-8 object-contain" />
              ) : (
                <Upload size={18} />
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={EMOJI_ACCEPT}
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {file ? (
              // How it will look in a line of text and on its own (shown large).
              <div className="easel-chat-emoji-preview" aria-label="Preview">
                <span className="flex min-w-0 items-center gap-1.5">
                  <img src={file.preview} alt="" className="h-[22px] w-[22px] shrink-0" />
                  <span className="truncate font-mono text-[13px] text-[var(--text-secondary)]">
                    :{name || "name"}:
                  </span>
                </span>
                <img src={file.preview} alt="" className="h-12 w-12 shrink-0" />
              </div>
            ) : (
              <div className="min-w-0 flex-1 text-[13px] text-[var(--text-secondary)]">
                Choose an image, or drop one here.
              </div>
            )}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Name</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-[13px] text-[var(--text-tertiary)]">
                :
              </span>
              <Input
                value={name}
                maxLength={32}
                onChange={(e) => {
                  setName(typedEmojiName(e.target.value));
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isComposingKey(e)) {
                    e.preventDefault();
                    void save();
                  }
                }}
                placeholder="party_parrot"
                className="px-4 font-mono text-[13px]"
                aria-invalid={!!error || undefined}
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[13px] text-[var(--text-tertiary)]">
                :
              </span>
            </div>
            {error ? (
              <span className="text-[12px] text-[var(--danger-text)]" role="alert">
                {error}
              </span>
            ) : (
              <span className="text-[12px] text-[var(--text-tertiary)]">
                2–32 characters: letters, numbers, dashes and underscores.
              </span>
            )}
          </label>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void save()}
            disabled={!file || !EMOJI_NAME.test(name)}
            loading={saving}
          >
            Add emoji
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
