"use client";

import { uploadFile } from "@/lib/upload";
import { Loader2, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "./button";
import { type CoverValue, GRADIENTS } from "./gradients";
import { Input } from "./inputs";
import { UnsplashPicker } from "./unsplash-picker";

export { GRADIENTS, gradientCss } from "./gradients";
export type { CoverValue } from "./gradients";

export function CoverPicker({
  onChange,
  onRemove,
}: {
  onChange: (cover: CoverValue) => void;
  onRemove: () => void;
}) {
  const [tab, setTab] = useState<"gallery" | "upload" | "link" | "unsplash">("gallery");
  const [url, setUrl] = useState("");
  const [uploading, setUploading] = useState(false);

  return (
    <div className="w-[480px]">
      <div className="flex items-center gap-1 border-b border-[var(--border)] px-2 py-1.5">
        {(["gallery", "upload", "link", "unsplash"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`h-6 rounded-[8px] px-2 text-[13px] capitalize transition-colors ${
              tab === t
                ? "bg-[var(--bg-hover)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {t}
          </button>
        ))}
        <Button size="xs" variant="subtle" className="ml-auto" onClick={onRemove}>
          Remove
        </Button>
      </div>

      {tab === "gallery" ? (
        <div className="grid grid-cols-4 gap-2 p-3">
          {GRADIENTS.map((g) => (
            <button
              key={g.id}
              type="button"
              title={g.name}
              onClick={() => onChange({ type: "gradient", id: g.id, position: 50 })}
              className="h-16 rounded-[8px] transition-transform hover:scale-[1.03]"
              style={{ background: g.css }}
            />
          ))}
        </div>
      ) : null}

      {tab === "upload" ? (
        <div className="flex flex-col items-center gap-2 p-6">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border border-dashed border-[var(--border-strong)] px-6 py-8 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
            {uploading ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
            {uploading ? "Uploading…" : "Upload an image"}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setUploading(true);
                try {
                  const fileId = await uploadFile(file);
                  onChange({ type: "file", fileId, position: 50 });
                } finally {
                  setUploading(false);
                }
              }}
            />
          </label>
          <p className="text-[12px] text-[var(--text-tertiary)]">
            Recommended size is 1500×600 pixels.
          </p>
        </div>
      ) : null}

      {tab === "link" ? (
        <form
          className="flex flex-col gap-2 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onChange({ type: "external", url: url.trim(), position: 50 });
          }}
        >
          <Input
            placeholder="Paste an image link…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" variant="primary" size="sm">
            Submit
          </Button>
        </form>
      ) : null}

      {tab === "unsplash" ? <UnsplashPicker onChange={onChange} /> : null}
    </div>
  );
}
