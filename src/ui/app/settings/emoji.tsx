"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Search, Smile, Trash2, Upload } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../providers";
import {
  SettingsEmpty,
  SettingsSearch,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  rowDangerActionClass,
} from "./primitives";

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
  const confirm = useConfirm();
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
    const ok = await confirm({
      title: `Remove :${e.name}:?`,
      description: "It disappears from the emoji picker for everyone in the workspace.",
      confirmLabel: "Remove emoji",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/workspace/emoji/${e.id}`);
      setEmoji((prev) => (prev ?? []).filter((x) => x.id !== e.id));
      window.dispatchEvent(new Event("easel:custom-emoji-changed"));
      toast(`:${e.name}: removed`);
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
              className="easel-hover flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-hover)] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
              aria-label={pending ? "Choose a different image" : "Choose an image"}
            >
              {pending ? (
                <img src={pending.preview} alt="" className="h-8 w-8 object-contain" />
              ) : (
                <Upload size={16} aria-hidden />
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
                <div className="flex h-8 min-w-[180px] flex-1 items-center rounded-[8px] bg-[var(--bg-input)] px-2 font-mono text-[13px] shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]">
                  <span className="text-[var(--text-tertiary)]" aria-hidden>
                    :
                  </span>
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
                  <span className="text-[var(--text-tertiary)]" aria-hidden>
                    :
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={saving}
                  onClick={() => setPending(null)}
                >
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
        title={
          <>
            Custom emoji
            {emoji?.length ? (
              <span className="ml-1.5 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
                {emoji.length}
              </span>
            ) : null}
          </>
        }
        actions={
          emoji && emoji.length > 8 ? (
            <SettingsSearch value={query} onChange={setQuery} placeholder="Search emoji" />
          ) : null
        }
      >
        {emoji === null ? (
          <SettingsSkeleton table />
        ) : shown.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="w-7 shrink-0" />
              <span className="min-w-0 flex-1">Name</span>
              <span className="hidden w-[200px] sm:block">Added by</span>
              <span className="w-7 shrink-0" />
            </div>
            {shown.map((e) => (
              <div key={e.id} data-tr data-compact className="group gap-3">
                <span className="flex w-7 shrink-0 items-center justify-center">
                  <img
                    src={`/api/files/${e.fileId}?v=thumb`}
                    alt=""
                    loading="lazy"
                    className="h-6 w-6 object-contain"
                  />
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]">:{e.name}:</span>
                <span className="hidden w-[200px] truncate text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
                  {e.createdBy?.name ?? "Someone"} · {relativeTime(e.createdAt)}
                </span>
                <span className="w-7 shrink-0">
                  {isAdmin || e.createdBy?.id === user.id ? (
                    <Tooltip label="Remove emoji">
                      <button
                        type="button"
                        className={rowDangerActionClass}
                        aria-label={`Remove :${e.name}:`}
                        onClick={() => void remove(e)}
                      >
                        <Trash2 size={15} aria-hidden />
                      </button>
                    </Tooltip>
                  ) : null}
                </span>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty
            icon={q ? <Search size={16} /> : <Smile size={16} />}
            description={
              q || user.role === "guest"
                ? undefined
                : "Upload an image above and everyone can use it in the emoji picker."
            }
          >
            {q ? `No emoji match “${query.trim()}”` : "No custom emoji yet"}
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
