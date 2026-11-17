"use client";

import { cn } from "@/lib/cn";
import { uploadFile } from "@/lib/upload";
import { Loader2, Upload } from "@/ui/icons";
import { useState } from "react";
import { Button } from "./button";
import { type CoverValue, GRADIENTS } from "./gradients";
import { Input } from "./inputs";
import { useToast } from "./toast";
import { UnsplashPicker } from "./unsplash-picker";

export { GRADIENTS, gradientCss } from "./gradients";
export type { CoverValue } from "./gradients";

const TABS = [
  ["gallery", "Gallery"],
  ["upload", "Upload"],
  ["link", "Link"],
  ["unsplash", "Unsplash"],
] as const;

export function CoverPicker({
  onChange,
  onRemove,
}: {
  onChange: (cover: CoverValue) => void;
  onRemove: () => void;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("gallery");
  const [url, setUrl] = useState("");
  const [uploading, setUploading] = useState(false);

  return (
    <div className="w-[480px] max-w-[calc(100vw-24px)]">
      <div
        role="tablist"
        aria-label="Cover source"
        className="flex items-center gap-1 border-b border-[var(--border)] px-2.5 pt-1"
      >
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "easel-hover relative flex h-9 items-center px-1.5 text-[14px] font-medium",
              tab === id
                ? "text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {label}
            {tab === id ? (
              <span
                aria-hidden
                className="easel-tab-underline absolute inset-x-1.5 -bottom-px h-0.5 rounded-full bg-[var(--text-primary)]"
              />
            ) : null}
          </button>
        ))}
        <button
          type="button"
          onClick={onRemove}
          className="easel-hover ml-auto flex h-7 items-center rounded-[6px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
        >
          Remove
        </button>
      </div>

      {tab === "gallery" ? (
        <div className="p-3">
          <div className="mb-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            Gradients
          </div>
          <div className="grid grid-cols-4 gap-2">
            {GRADIENTS.map((g) => (
              <button
                key={g.id}
                type="button"
                title={g.name}
                aria-label={`${g.name} gradient`}
                onClick={() => onChange({ type: "gradient", id: g.id, position: 50 })}
                className="h-16 rounded-[6px] transition-opacity hover:opacity-85 active:opacity-70"
                style={{ background: g.css }}
              />
            ))}
          </div>
        </div>
      ) : null}

      {tab === "upload" ? (
        <div className="flex flex-col gap-2 p-3">
          <label
            aria-busy={uploading || undefined}
            className={cn(
              "easel-hover flex cursor-pointer flex-col items-center gap-2 rounded-[6px] border border-dashed border-[var(--border-strong)] px-6 py-8 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-within:border-[var(--accent)]",
              uploading && "pointer-events-none",
            )}
          >
            {uploading ? (
              <Loader2 size={16} className="easel-spin" aria-hidden />
            ) : (
              <Upload size={16} aria-hidden />
            )}
            {uploading ? "Uploading…" : "Upload an image"}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={uploading}
              onChange={async (e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                setUploading(true);
                try {
                  const fileId = await uploadFile(file);
                  onChange({ type: "file", fileId, position: 50 });
                } catch {
                  toast("Couldn’t upload the image", { tone: "error" });
                } finally {
                  input.value = "";
                  setUploading(false);
                }
              }}
            />
          </label>
          <p className="text-center text-[12px] text-[var(--text-tertiary)]">
            Recommended size is 1500×600 pixels.
          </p>
        </div>
      ) : null}

      {tab === "link" ? (
        <form
          className="flex flex-col gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onChange({ type: "external", url: url.trim(), position: 50 });
          }}
        >
          <Input
            autoFocus
            aria-label="Image link"
            placeholder="Paste an image link…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={!url.trim()}>
            Use this image
          </Button>
          <p className="text-center text-[12px] text-[var(--text-tertiary)]">
            Works with any image from the web.
          </p>
        </form>
      ) : null}

      {tab === "unsplash" ? <UnsplashPicker onChange={onChange} /> : null}
    </div>
  );
}
