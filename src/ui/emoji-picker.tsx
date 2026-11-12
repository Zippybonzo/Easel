"use client";

import { notionColors } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { uploadFile } from "@/lib/upload";
import { ArrowLeft, Loader2, Search, Shuffle, Upload, X } from "@/ui/icons";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Icon, loadIconNames } from "./icon";
import type { PageIconValue } from "./page-icon";

const Picker = dynamic(() => import("@emoji-mart/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[380px] w-[352px] items-center justify-center">
      <Loader2 size={18} className="animate-spin text-[var(--text-tertiary)]" />
    </div>
  ),
});

const ALL_TABS = ["Icons", "Emoji", "Upload"] as const;
type Tab = (typeof ALL_TABS)[number];

export function IconPicker({
  value,
  onChange,
  onRemove,
  allowedTabs,
}: {
  value?: PageIconValue;
  onChange: (icon: PageIconValue) => void;
  onRemove?: () => void;
  allowedTabs?: Tab[];
}) {
  const tabs = allowedTabs ?? [...ALL_TABS];
  const [tab, setTab] = useState<Tab>(tabs.includes("Icons") ? "Icons" : (tabs[0] ?? "Icons"));
  const [query, setQuery] = useState("");
  const [selectedIcon, setSelectedIcon] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [emojiData, setEmojiData] = useState<any>(null);
  const [iconNames, setIconNames] = useState<string[] | null>(null);

  useEffect(() => {
    if (tab !== "Icons" || iconNames) return;
    let live = true;
    loadIconNames()
      .then((names) => {
        if (live) setIconNames(names);
      })
      .catch(() => {
        if (live) setIconNames([]);
      });
    return () => {
      live = false;
    };
  }, [tab, iconNames]);

  if (tab === "Emoji" && !emojiData)
    import("@emoji-mart/data").then((m) => setEmojiData(m.default));
  const customEmoji = useCustomEmoji(tab === "Emoji");

  const icons = (iconNames ?? [])
    .filter((n) => n.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 300);

  const switchTab = (t: Tab) => {
    setSelectedIcon(null);
    setTab(t);
  };

  const randomIcon = () => {
    if (!iconNames?.length) return;
    setSelectedIcon(iconNames[Math.floor(Math.random() * iconNames.length)]!);
  };

  return (
    <div className="w-[400px] overflow-hidden rounded-[12px] bg-[var(--bg-primary)]">
      <div className="flex items-center gap-3 px-3 pt-2.5">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => switchTab(t)}
            className={`pb-1.5 text-[13px] transition-colors ${
              tab === t
                ? "font-semibold text-[var(--text-primary)] underline decoration-2 underline-offset-4"
                : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <div className="ml-auto pb-1.5">
          {onRemove || value ? (
            <button
              type="button"
              onClick={onRemove}
              className="text-[13px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>

      {tab === "Icons" ? (
        <div
          className="max-h-[380px] overflow-y-auto overscroll-contain px-3 pb-3 easel-scroll"
          onWheelCapture={(e) => e.stopPropagation()}
        >
          {selectedIcon ? (
            <div>
              <div className="mb-2 flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedIcon(null)}
                  aria-label="Back to icons"
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <ArrowLeft size={14} />
                </button>
                <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[var(--bg-hover)]">
                  <Icon name={selectedIcon} size={18} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">{selectedIcon}</div>
                  <div className="text-[12px] text-[var(--text-tertiary)]">Choose a color</div>
                </div>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {notionColors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    onClick={() => onChange({ type: "lucide", name: selectedIcon, color: c })}
                    className="flex flex-col items-center gap-1 rounded-[10px] py-2 hover:bg-[var(--bg-hover)]"
                  >
                    <Icon
                      name={selectedIcon}
                      size={20}
                      style={c !== "default" ? { color: `var(--color-text-${c})` } : undefined}
                    />
                    <span className="text-[10px] capitalize text-[var(--text-tertiary)]">{c}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-2 flex items-center gap-1.5">
                <div className="flex h-7 flex-1 items-center gap-1.5 rounded-[8px] bg-[var(--bg-hover)] px-2">
                  <Search size={13} className="shrink-0 text-[var(--text-tertiary)]" />
                  <input
                    data-bare
                    placeholder="Filter..."
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSelectedIcon(null);
                    }}
                    className="w-full bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                      aria-label="Clear filter"
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={randomIcon}
                  title="Random icon"
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
                >
                  <Shuffle size={13} />
                </button>
                {onRemove ? (
                  <button
                    type="button"
                    onClick={onRemove}
                    title="Remove"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <X size={13} />
                  </button>
                ) : null}
              </div>
              <div className="mb-1 text-[12px] font-medium text-[var(--text-secondary)]">Icons</div>
              {iconNames ? (
                <div className="grid grid-cols-10 gap-0.5">
                  {icons.map((name) => (
                    <button
                      key={name}
                      type="button"
                      title={name}
                      className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      onClick={() => setSelectedIcon(name)}
                    >
                      <Icon name={name} size={17} />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex h-[120px] items-center justify-center">
                  <Loader2 size={18} className="animate-spin text-[var(--text-tertiary)]" />
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {tab === "Emoji" ? (
        emojiData ? (
          <Picker
            data={emojiData}
            theme="auto"
            previewPosition="none"
            skinTonePosition="search"
            navPosition="top"
            perLine={9}
            custom={
              customEmoji.length ? [{ id: "custom", name: "Custom", emojis: customEmoji }] : []
            }
            onEmojiSelect={(e: any) =>
              e.native
                ? onChange({ type: "emoji", emoji: e.native })
                : e.src
                  ? onChange({ type: "file", fileId: String(e.id).replace(/^custom-/, "") })
                  : undefined
            }
          />
        ) : (
          <div className="flex h-[380px] items-center justify-center">
            <Loader2 size={18} className="animate-spin text-[var(--text-tertiary)]" />
          </div>
        )
      ) : null}

      {tab === "Upload" ? (
        <div className="flex flex-col items-center gap-3 p-6">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border border-dashed border-[var(--border-strong)] px-6 py-8 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
            {uploading ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
            {uploading ? "Uploading…" : "Choose an image"}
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
                  onChange({ type: "file", fileId });
                } finally {
                  setUploading(false);
                }
              }}
            />
          </label>
          <p className="text-[12px] text-[var(--text-tertiary)]">
            Images work best at 280×280 pixels or larger.
          </p>
        </div>
      ) : null}
    </div>
  );
}

type PickerCustomEmoji = { id: string; name: string; keywords: string[]; skins: { src: string }[] };

let customEmojiCache: { at: number; list: Promise<PickerCustomEmoji[]> } | null = null;

if (typeof window !== "undefined")
  window.addEventListener("easel:custom-emoji-changed", () => {
    customEmojiCache = null;
  });

/** The workspace's custom emoji, shaped for emoji-mart's `custom` categories. */
function useCustomEmoji(enabled: boolean): PickerCustomEmoji[] {
  const [list, setList] = useState<PickerCustomEmoji[]>([]);
  useEffect(() => {
    if (!enabled) return;
    if (!customEmojiCache || Date.now() - customEmojiCache.at > 60_000)
      customEmojiCache = {
        at: Date.now(),
        list: apiGet<{ emoji: { name: string; fileId: string }[] }>("/api/workspace/emoji")
          .then((r) =>
            r.emoji.map((e) => ({
              id: `custom-${e.fileId}`,
              name: e.name,
              keywords: [e.name, "custom"],
              skins: [{ src: `/api/files/${e.fileId}?v=thumb` }],
            })),
          )
          .catch(() => {
            customEmojiCache = null;
            return [];
          }),
      };
    let live = true;
    customEmojiCache.list.then((v) => {
      if (live) setList(v);
    });
    return () => {
      live = false;
    };
  }, [enabled]);
  return list;
}

export function teamspaceIconToValue(icon: string | null): PageIconValue {
  if (!icon) return null;
  if (icon.startsWith("lucide:")) {
    const rest = icon.slice(7);
    const sep = rest.lastIndexOf(":");
    if (sep > 0) {
      return { type: "lucide", name: rest.slice(0, sep), color: rest.slice(sep + 1) };
    }
    return { type: "lucide", name: rest, color: "default" };
  }
  if (icon.startsWith("file:")) return { type: "file", fileId: icon.slice(5) };
  return { type: "emoji", emoji: icon };
}

export function teamspaceValueToString(icon: PageIconValue): string | null {
  if (!icon) return null;
  if (icon.type === "emoji") return icon.emoji;
  if (icon.type === "lucide")
    return `lucide:${icon.name}${icon.color && icon.color !== "default" ? `:${icon.color}` : ""}`;
  if (icon.type === "file") return `file:${icon.fileId}`;
  return null;
}

export function TeamspaceIconDisplay({ icon, size = 14 }: { icon: string | null; size?: number }) {
  if (!icon) return null;
  if (icon.startsWith("lucide:")) {
    const rest = icon.slice(7);
    const sep = rest.lastIndexOf(":");
    const name = sep > 0 ? rest.slice(0, sep) : rest;
    const color = sep > 0 ? rest.slice(sep + 1) : "default";
    return (
      <Icon
        name={name}
        size={size}
        style={color !== "default" ? { color: `var(--color-text-${color})` } : undefined}
      />
    );
  }
  if (icon.startsWith("file:"))
    return (
      <img
        src={`/api/files/${icon.slice(5)}?v=thumb`}
        alt=""
        className="rounded-[3px] object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      style={{ width: size, height: size, fontSize: size }}
      className="inline-flex items-center justify-center leading-none"
    >
      {icon}
    </span>
  );
}
