"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { uploadFile } from "@/lib/upload";
import { Button, iconButtonClass } from "@/ui/button";
import { Search, Trash2, Upload } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../providers";
import { SettingsEmpty, SettingsSection, SettingsSkeleton, SettingsTable } from "./primitives";

export type CustomEmoji = {
  id: string;
  name: string;
  fileId: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

const MAX_BYTES = 1024 * 1024;

const suggestName = (fileName: string) =>
  fileName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[\s.]+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);

export function EmojiSettings() {
  const { toast } = useToast();
  const { user } = useWorkspace();
  const isAdmin = user.role === "owner" || user.role === "admin";
  const [emoji, setEmoji] = useState<CustomEmoji[] | null>(null);
  const [pending, setPending] = useState<{ file: File; preview: string } | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiGet<{ emoji: CustomEmoji[] }>("/api/workspace/emoji")
      .then((r) => setEmoji(r.emoji))
      .catch(() => setEmoji([]));
  }, []);

  useEffect(() => () => (pending ? URL.revokeObjectURL(pending.preview) : undefined), [pending]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast("Choose an image file", { tone: "error" });
      return;
    }
    if (file.size > MAX_BYTES) {
      toast("Emoji images can be up to 1 MB", { tone: "error" });
      return;
    }
    setPending({ file, preview: URL.createObjectURL(file) });
    setName(suggestName(file.name));
  };

  const save = async () => {
    if (!pending) return;
    setSaving(true);
    try {
      const fileId = await uploadFile(pending.file);
      const res = await apiPost<{ emoji: CustomEmoji }>("/api/workspace/emoji", { name, fileId });
      setEmoji((prev) => [...(prev ?? []), res.emoji].sort((a, b) => a.name.localeCompare(b.name)));
      setPending(null);
      setName("");
      window.dispatchEvent(new Event("easel:custom-emoji-changed"));
      toast(`:${res.emoji.name}: added`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not add the emoji", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: CustomEmoji) => {
    try {
      await apiDelete(`/api/workspace/emoji/${e.id}`);
      setEmoji((prev) => (prev ?? []).filter((x) => x.id !== e.id));
      window.dispatchEvent(new Event("easel:custom-emoji-changed"));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not remove the emoji", {
        tone: "error",
      });
    }
  };

  const q = query.trim().toLowerCase().replace(/:/g, "");
  const shown = (emoji ?? []).filter((e) => !q || e.name.includes(q));

  return (
    <>
      {user.role !== "guest" ? (
        <SettingsSection
          title="Add custom emoji"
          description="Square images work best. PNG, GIF, JPG or WebP up to 1 MB. Everyone in the workspace can use them in the emoji picker and as page icons."
        >
          <div className="flex flex-wrap items-center gap-3 py-3" data-settings-row>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="easel-hover flex h-14 w-14 shrink-0 items-center justify-center rounded-[10px] bg-[var(--bg-hover)] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
              aria-label={pending ? "Choose a different image" : "Choose an image"}
            >
              {pending ? (
                <img src={pending.preview} alt="" className="h-8 w-8 object-contain" />
              ) : (
                <Upload size={18} />
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/gif,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {pending ? (
              <form
                className="easel-fade flex min-w-0 flex-1 flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <div className="flex h-8 min-w-[180px] flex-1 items-center rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border-strong)] focus-within:shadow-[var(--shadow-focus)]">
                  <span className="text-[var(--text-tertiary)]">:</span>
                  <input
                    data-bare
                    autoFocus
                    aria-label="Emoji name"
                    value={name}
                    maxLength={32}
                    onChange={(e) =>
                      setName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "_"))
                    }
                    className="min-w-0 flex-1 bg-transparent outline-none"
                  />
                  <span className="text-[var(--text-tertiary)]">:</span>
                </div>
                <Button size="sm" variant="subtle" onClick={() => setPending(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  type="submit"
                  loading={saving}
                  disabled={name.length < 2}
                >
                  Add emoji
                </Button>
              </form>
            ) : (
              <div className="min-w-0 flex-1">
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                  Upload image
                </Button>
              </div>
            )}
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title={emoji?.length ? `Custom emoji (${emoji.length})` : "Custom emoji"}
        actions={
          emoji && emoji.length > 8 ? (
            <label className="flex h-7 w-[180px] items-center gap-1.5 rounded-[8px] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border-strong)] focus-within:shadow-[var(--shadow-focus)]">
              <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
              <input
                data-bare
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search emoji"
                aria-label="Search emoji"
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-tertiary)]"
              />
            </label>
          ) : null
        }
      >
        {emoji === null ? (
          <SettingsSkeleton />
        ) : shown.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="w-8" />
              <span className="min-w-0 flex-1">Name</span>
              <span className="hidden w-[180px] sm:block">Added by</span>
              <span className="w-7" />
            </div>
            {shown.map((e) => (
              <div key={e.id} data-tr className="gap-3">
                <span className="flex w-8 items-center justify-center">
                  <img
                    src={`/api/files/${e.fileId}?v=thumb`}
                    alt={`:${e.name}:`}
                    className="h-6 w-6 object-contain"
                  />
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]">:{e.name}:</span>
                <span className="hidden w-[180px] truncate text-[13px] text-[var(--text-secondary)] sm:block">
                  {e.createdBy?.name ?? "Someone"}, {relativeTime(e.createdAt)}
                </span>
                <span className="w-7">
                  {isAdmin || e.createdBy?.id === user.id ? (
                    <button
                      type="button"
                      className={iconButtonClass}
                      aria-label={`Remove :${e.name}:`}
                      onClick={() => void remove(e)}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </span>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty>
            {q ? `No emoji match "${query.trim()}".` : "No custom emoji yet."}
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
