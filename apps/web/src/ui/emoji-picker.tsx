"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { readStorage, writeStorage } from "@/lib/storage";
import { uploadFile } from "@/lib/upload";
import { ArrowLeft, Loader2, Search, Shuffle, Upload, X } from "@/ui/icons";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { iconButtonClass } from "./button";
import { EmptyState } from "./empty-state";
import { EASEL_ICON, Icon, loadIconNames } from "./icon";
import type { PageIconValue } from "./page-icon";
import { useToast } from "./toast";
import { Tooltip } from "./tooltip";

function EmojiLoading() {
  return (
    <div className="flex h-[435px] w-full items-center justify-center">
      <Loader2 size={16} className="easel-spin text-[var(--text-tertiary)]" aria-hidden />
    </div>
  );
}

const Picker = dynamic(() => import("@emoji-mart/react"), {
  ssr: false,
  loading: () => <EmojiLoading />,
});

/*
 * emoji-mart draws itself as its own card. These put it flush inside ours: no shadow or corners
 * of its own, the app's font, and the full width of the popover. They have to land on the
 * element itself, because its stylesheet sets them on `:host`.
 */
const emojiHostClass =
  "[&_em-emoji-picker]:w-full [&_em-emoji-picker]:[--border-radius:0px] [&_em-emoji-picker]:[--shadow:none] [&_em-emoji-picker]:[--font-family:var(--font-sans)] [&_em-emoji-picker]:[--font-size:14px]";

/* Its colours are "r, g, b" triplets, which the app's tokens are not; these mirror --bg-primary and --text-primary. */
const EMOJI_COLORS = {
  light: { background: "255, 255, 255", color: "55, 53, 47" },
  dark: { background: "25, 25, 25", color: "211, 211, 211" },
  amoled: { background: "0, 0, 0", color: "207, 207, 207" },
} as const;

type AppTheme = keyof typeof EMOJI_COLORS;

const subscribeTheme = (notify: () => void) => {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
};
const readAppTheme = (): AppTheme => {
  const theme = document.documentElement.dataset.theme;
  return theme === "dark" || theme === "amoled" ? theme : "light";
};

/** The theme painted on the page, which a "system" preference resolves and the OS alone does not tell. */
const useAppTheme = () =>
  useSyncExternalStore(subscribeTheme, readAppTheme, () => "light" as const);

/** emoji-mart is as wide as its rows plus 28px of padding and scrollbar; fill `width` exactly. */
function emojiGrid(width: number) {
  const room = Math.max(0, width - 28);
  const perLine = Math.max(6, Math.min(10, Math.floor(room / 36)));
  return { perLine, emojiButtonSize: Math.max(30, Math.floor(room / perLine)) };
}

const ALL_TABS = ["Icons", "Emoji", "Upload"] as const;
type Tab = (typeof ALL_TABS)[number];

const RECENT_KEY = "easel-recent-icons";
const RECENT_LIMIT = 10;

/** Shown above the alphabetical list, which otherwise opens on a wall of arrows. */
const COMMON_ICONS = [
  EASEL_ICON,
  "star",
  "heart",
  "house",
  "flag",
  "bookmark",
  "book-open",
  "file-text",
  "folder",
  "calendar",
  "clock",
  "circle-check",
  "list-checks",
  "target",
  "rocket",
  "lightbulb",
  "zap",
  "users",
  "user",
  "message-circle",
  "mail",
  "bell",
  "briefcase",
  "graduation-cap",
  "trophy",
  "chart-column",
  "wallet",
  "shopping-cart",
  "gift",
  "globe",
  "map-pin",
  "image",
  "camera",
  "music",
  "code",
  "wrench",
  "settings",
  "sun",
  "moon",
  "leaf",
  "smile",
];

const squash = (name: string) => name.replace(/[^a-z0-9]/gi, "").toLowerCase();

const iconLabel = (name: string) => {
  const words = name.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function readRecentIcons(): string[] {
  try {
    const parsed: unknown = JSON.parse(readStorage(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

const sectionLabelClass = "mb-1 mt-2 px-0.5 text-[12px] font-medium text-[var(--text-tertiary)]";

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
  const { toast } = useToast();
  const tabs = allowedTabs ?? [...ALL_TABS];
  const [tab, setTab] = useState<Tab>(() => {
    const preferred: Tab =
      value?.type === "lucide" ? "Icons" : value?.type === "file" ? "Upload" : "Emoji";
    return tabs.includes(preferred) ? preferred : (tabs[0] ?? "Icons");
  });
  const [query, setQuery] = useState("");
  const [selectedIcon, setSelectedIcon] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [emojiData, setEmojiData] = useState<any>(null);
  const [iconNames, setIconNames] = useState<string[] | null>(null);
  const [recent] = useState(readRecentIcons);
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  const appTheme = useAppTheme();

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el?.clientWidth) setWidth(el.clientWidth);
  }, []);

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
  const flags = useMemo(() => (emojiData ? flagCategory(emojiData) : []), [emojiData]);

  const needle = query.trim().toLowerCase().replace(/\s+/g, "-");
  const icons = (iconNames ?? []).filter((n) => n.toLowerCase().includes(needle)).slice(0, 300);
  const known = new Set(iconNames ?? []);
  // The list holds PascalCase names; the common ones are written in Lucide's kebab-case.
  const bySquash = new Map((iconNames ?? []).map((n) => [squash(n), n]));
  const recentIcons = needle ? [] : recent.filter((n) => known.has(n));
  const commonIcons = needle
    ? []
    : COMMON_ICONS.flatMap((n) => {
        const name = bySquash.get(squash(n));
        return name ? [name] : [];
      });
  const current = value?.type === "lucide" ? squash(value.name) : null;
  const currentColor = value?.type === "lucide" ? (value.color ?? "default") : null;

  const switchTab = (t: Tab) => {
    setSelectedIcon(null);
    setTab(t);
  };

  const randomIcon = () => {
    if (!iconNames?.length) return;
    setSelectedIcon(iconNames[Math.floor(Math.random() * iconNames.length)]!);
  };

  const chooseIcon = (name: string, color: string) => {
    writeStorage(
      RECENT_KEY,
      JSON.stringify([name, ...recent.filter((n) => n !== name)].slice(0, RECENT_LIMIT)),
    );
    onChange({ type: "lucide", name, color });
  };

  const iconCell = (name: string) => {
    const active = current === squash(name);
    return (
      <button
        key={name}
        type="button"
        title={iconLabel(name)}
        aria-label={iconLabel(name)}
        aria-pressed={active}
        className={cn(
          "easel-hover flex h-8 items-center justify-center rounded-[6px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
          active && "bg-[var(--bg-active)]",
        )}
        onClick={() => setSelectedIcon(name)}
      >
        <Icon name={name} size={17} />
      </button>
    );
  };

  return (
    <div
      ref={rootRef}
      className="w-[400px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[8px] bg-[var(--bg-primary)]"
    >
      <div
        role="tablist"
        aria-label="Icon type"
        className="flex items-center gap-1 border-b border-[var(--border)] px-2.5 pt-1"
      >
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            // One tab stop for the row; arrows move between tabs (the APG tabs pattern), so
            // opening the picker never lands on a tab other than the one showing.
            tabIndex={tab === t ? 0 : -1}
            onClick={() => switchTab(t)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const i = tabs.indexOf(t);
              const next =
                tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
              switchTab(next);
              const row = e.currentTarget.parentElement;
              requestAnimationFrame(() =>
                row?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]')?.focus(),
              );
            }}
            className={cn(
              "easel-hover relative flex h-9 items-center px-1.5 text-[14px] font-medium",
              tab === t
                ? "text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {t}
            {tab === t ? (
              <span
                aria-hidden
                className="easel-tab-underline absolute inset-x-1.5 -bottom-px h-0.5 rounded-full bg-[var(--text-primary)]"
              />
            ) : null}
          </button>
        ))}
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            className="easel-hover ml-auto flex h-7 items-center rounded-[6px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
          >
            Remove
          </button>
        ) : null}
      </div>

      {tab === "Icons" ? (
        <div
          className="max-h-[380px] overflow-y-auto overscroll-contain px-3 pb-3 pt-2.5 easel-scroll"
          onWheelCapture={(e) => e.stopPropagation()}
        >
          {selectedIcon ? (
            <div>
              <div className="mb-2.5 flex items-center gap-2">
                <Tooltip label="Back to icons">
                  <button
                    type="button"
                    onClick={() => setSelectedIcon(null)}
                    aria-label="Back to icons"
                    className={iconButtonClass}
                  >
                    <ArrowLeft size={16} />
                  </button>
                </Tooltip>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-hover)]">
                  <Icon name={selectedIcon} size={18} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium leading-[18px]">
                    {iconLabel(selectedIcon)}
                  </div>
                  <div className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    Choose a color
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {notionColors.map((c) => {
                  const active = current === squash(selectedIcon) && currentColor === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={active}
                      onClick={() => chooseIcon(selectedIcon, c)}
                      className={cn(
                        "easel-hover flex flex-col items-center gap-1.5 rounded-[6px] pb-1.5 pt-2.5 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
                        active && "bg-[var(--bg-hover)]",
                      )}
                    >
                      <Icon
                        name={selectedIcon}
                        size={20}
                        style={c !== "default" ? { color: `var(--color-text-${c})` } : undefined}
                      />
                      <span className="text-[11px] capitalize leading-[14px] text-[var(--text-secondary)]">
                        {c}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-1">
                <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[6px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]">
                  <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
                  <input
                    data-bare
                    aria-label="Filter icons"
                    placeholder="Filter icons"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSelectedIcon(null);
                    }}
                    className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="easel-hover -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                      aria-label="Clear filter"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
                <Tooltip label="Random icon">
                  <button
                    type="button"
                    onClick={randomIcon}
                    disabled={!iconNames?.length}
                    aria-label="Random icon"
                    className={cn(iconButtonClass, "h-8 w-8 text-[var(--text-secondary)]")}
                  >
                    <Shuffle size={16} />
                  </button>
                </Tooltip>
              </div>
              {iconNames ? (
                icons.length ? (
                  <>
                    {recentIcons.length ? (
                      <>
                        <div className={sectionLabelClass}>Recent</div>
                        <div className="grid grid-cols-10 gap-0.5">{recentIcons.map(iconCell)}</div>
                      </>
                    ) : null}
                    {commonIcons.length ? (
                      <>
                        <div className={sectionLabelClass}>Common</div>
                        <div className="grid grid-cols-10 gap-0.5">{commonIcons.map(iconCell)}</div>
                      </>
                    ) : null}
                    <div className={sectionLabelClass}>{needle ? "Results" : "All icons"}</div>
                    <div className="grid grid-cols-10 gap-0.5">{icons.map(iconCell)}</div>
                  </>
                ) : (
                  <EmptyState
                    compact
                    icon={<Search size={16} />}
                    title={
                      iconNames.length ? `No icons match “${query.trim()}”` : "Icons couldn’t load"
                    }
                    description={
                      iconNames.length
                        ? "Try a simpler word, such as “star” or “file”."
                        : "Check your connection and open the picker again."
                    }
                  />
                )
              ) : (
                <div className="flex h-[160px] items-center justify-center">
                  <Loader2
                    size={16}
                    className="easel-spin text-[var(--text-tertiary)]"
                    aria-hidden
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {tab === "Emoji" ? (
        emojiData ? (
          <div
            className={emojiHostClass}
            style={
              {
                "--rgb-background": EMOJI_COLORS[appTheme].background,
                "--rgb-input": EMOJI_COLORS[appTheme].background,
                "--rgb-color": EMOJI_COLORS[appTheme].color,
                "--rgb-accent": "35, 131, 226",
                "--color-border": "var(--bg-hover)",
                "--color-border-over": "var(--bg-active)",
              } as React.CSSProperties
            }
          >
            <Picker
              autoFocus
              data={emojiData}
              theme={appTheme === "light" ? "light" : "dark"}
              previewPosition="none"
              skinTonePosition="search"
              navPosition="top"
              {...emojiGrid(width)}
              categories={PICKER_CATEGORIES}
              custom={[
                ...(customEmoji.length
                  ? [{ id: "custom", name: "Custom", emojis: customEmoji }]
                  : []),
                { id: "flags", name: "Flags", emojis: flags },
              ]}
              categoryIcons={{ flags: { svg: FLAG_ICON } }}
              onEmojiSelect={(e: any) =>
                e.native
                  ? onChange({ type: "emoji", emoji: e.native })
                  : typeof e.id === "string" && e.id.startsWith("flag-")
                    ? onChange({ type: "emoji", emoji: flagNative(emojiData, e.id.slice(5)) })
                    : e.src
                      ? onChange({ type: "file", fileId: String(e.id).replace(/^custom-/, "") })
                      : undefined
              }
            />
          </div>
        ) : (
          <EmojiLoading />
        )
      ) : null}

      {tab === "Upload" ? (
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
            {uploading ? "Uploading…" : "Choose an image"}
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
                  onChange({ type: "file", fileId });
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

const FLAG_CDN = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg";

/**
 * Windows draws flag emoji as letter pairs, so emoji-mart hides its native Flags category there.
 * We drop that category everywhere and offer image flags instead, so every platform sees the same set.
 */
const PICKER_CATEGORIES = [
  "frequent",
  "people",
  "nature",
  "foods",
  "activity",
  "places",
  "objects",
  "symbols",
];

const FLAG_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22V4M4 4h13l-2 4 2 4H4"/></svg>';

const flagNative = (data: any, id: string): string => data.emojis[id].skins[0].native;

function flagCategory(data: any): PickerCustomEmoji[] {
  const ids: string[] = data?.categories?.find((c: any) => c.id === "flags")?.emojis ?? [];
  return ids.flatMap((id) => {
    const e = data.emojis[id];
    const native: string | undefined = e?.skins?.[0]?.native;
    if (!native) return [];
    const code = [...native].map((c) => c.codePointAt(0)!.toString(16)).filter((c) => c !== "fe0f");
    return [
      {
        id: `flag-${id}`,
        name: e.name,
        keywords: [...(e.keywords ?? []), "flag"],
        skins: [{ src: `${FLAG_CDN}/${code.join("-")}.svg` }],
      },
    ];
  });
}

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
      className="inline-flex items-center justify-center leading-none text-[var(--emoji-ink)]"
    >
      {icon}
    </span>
  );
}
