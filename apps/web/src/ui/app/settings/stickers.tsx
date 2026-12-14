"use client";

import { ApiError, apiDelete, apiGet } from "@/lib/fetcher";
import {
  STICKER_ACCEPT,
  STICKER_NAME,
  type Sticker,
  addSticker,
  stickerFileProblem,
  suggestStickerName,
} from "@/lib/stickers";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Search, Sticker as StickerIcon, Trash2, Upload } from "@/ui/icons";
import { PanelError } from "@/ui/panel-error";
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

export function StickerSettings() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useWorkspace();
  const isAdmin = user.role === "owner" || user.role === "admin";
  const [stickers, setStickers] = useState<Sticker[] | null>(null);
  const [pending, setPending] = useState<{ file: File; preview: string } | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoadError(false);
    apiGet<{ stickers: Sticker[] }>("/api/workspace/stickers")
      .then((r) => setStickers(r.stickers))
      .catch(() => setLoadError(true));
  }, [attempt]);

  useEffect(() => () => (pending ? URL.revokeObjectURL(pending.preview) : undefined), [pending]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = stickerFileProblem(file);
    if (problem) {
      toast(problem, { tone: "error" });
      return;
    }
    setPending({ file, preview: URL.createObjectURL(file) });
    setName(suggestStickerName(file.name));
  };

  const save = async () => {
    if (!pending) return;
    setSaving(true);
    try {
      const added = await addSticker(pending.file, name);
      setStickers((prev) => [...(prev ?? []), added].sort((a, b) => a.name.localeCompare(b.name)));
      setPending(null);
      setName("");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not add the sticker", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: Sticker) => {
    const ok = await confirm({
      title: `Remove ${e.name}?`,
      description: "It disappears from the sticker picker for everyone in the workspace.",
      confirmLabel: "Remove sticker",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/workspace/stickers/${e.id}`);
      setStickers((prev) => (prev ?? []).filter((x) => x.id !== e.id));
      window.dispatchEvent(new Event("easel:stickers-changed"));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not remove the sticker", {
        tone: "error",
      });
    }
  };

  const q = query.trim().toLowerCase().replace(/:/g, "");
  const shown = (stickers ?? []).filter((e) => !q || e.name.includes(q));

  return (
    <>
      {user.role !== "guest" ? (
        <SettingsSection
          title="Add a sticker"
          description="PNG, GIF, JPG or WebP, up to 2 MB. Anyone in the workspace can send them in chat from the sticker button."
        >
          <div className="flex flex-wrap items-center gap-3 py-3" data-settings-row>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="easel-hover flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
              aria-label={pending ? "Choose a different image" : "Choose an image"}
            >
              {pending ? (
                <img src={pending.preview} alt="" className="h-8 w-8 object-contain" />
              ) : (
                <Upload size={16} />
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={STICKER_ACCEPT}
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
                <div className="flex h-8 min-w-[180px] flex-1 items-center rounded-[6px] bg-[var(--bg-input)] px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]">
                  <input
                    data-bare
                    autoFocus
                    aria-label="Sticker name"
                    value={name}
                    maxLength={32}
                    onChange={(e) => setName(e.target.value.replace(/\s+/g, " ").slice(0, 32))}
                    className="min-w-0 flex-1 bg-transparent outline-none"
                  />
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
                  disabled={!STICKER_NAME.test(name.trim())}
                >
                  Add sticker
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
            Stickers
            {stickers?.length ? (
              <span className="ml-1.5 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
                {stickers.length}
              </span>
            ) : null}
          </>
        }
        actions={
          stickers && stickers.length > 8 ? (
            <SettingsSearch value={query} onChange={setQuery} placeholder="Search stickers" />
          ) : null
        }
      >
        {stickers === null && loadError ? (
          <PanelError title="Couldn’t load stickers" onRetry={() => setAttempt((n) => n + 1)} />
        ) : stickers === null ? (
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
                    className="h-7 w-7 object-contain"
                  />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px]">{e.name}</span>
                <span className="hidden w-[200px] truncate text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
                  {e.createdBy?.name ?? "Someone"} · {relativeTime(e.createdAt)}
                </span>
                <span className="w-7 shrink-0">
                  {isAdmin || e.createdBy?.id === user.id ? (
                    <Tooltip label="Remove sticker">
                      <button
                        type="button"
                        className={rowDangerActionClass}
                        aria-label={`Remove ${e.name}`}
                        onClick={() => void remove(e)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </Tooltip>
                  ) : null}
                </span>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty
            icon={q ? <Search size={16} /> : <StickerIcon size={16} />}
            description={
              q || user.role === "guest"
                ? undefined
                : "Upload an image above and everyone can send it in chat."
            }
          >
            {q ? `No stickers match “${query.trim()}”` : "No stickers yet"}
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
