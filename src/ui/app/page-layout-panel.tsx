"use client";

import { LayoutGrid } from "@/database/ui/layout-grid";
import {
  ChoiceRow,
  Divider,
  PanelHeader,
  SectionLabel,
  SettingRow,
  ToggleRow,
  rowClass,
} from "@/database/ui/settings-rows";
import { cn } from "@/lib/cn";
import { type NotionColor, notionColors } from "@/lib/colors";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { dragDropAnimation } from "@/lib/motion";
import {
  APPEARANCE_KEYS,
  type CalloutStyle,
  type CoverHeight,
  DEFAULT_PAGE_STYLE,
  type DividerStyle,
  HEADER_PRESETS,
  HEADING_FONTS,
  type HeadingStyle,
  type IconShape,
  type LinkStyle,
  PAGE_HEADERS,
  PAGE_THEMES,
  type PageHeader,
  type PageModule,
  type PageStyle,
  type ResolvedPageWidth,
  THEME_PRESETS,
  type TitleWeight,
  applyHeaderPreset,
  applyThemePreset,
  compactPageStyle,
  effectiveHeader,
  isDefaultPageStyle,
  nearestNotionColor,
  pageStyleAttributes,
  resetKeys,
  resolvePageWidth,
  resolvedIconPosition,
  setTitleAlign,
} from "@/lib/page-style";
import { useIsMobile } from "@/lib/use-media-query";
import { GRADIENTS } from "@/ui/gradients";
import {
  BadgeCheck,
  Check,
  ChevronDown,
  Clock,
  CopyPlus,
  Eye,
  EyeOff,
  FileText,
  GripVertical,
  Layers,
  Link2,
  List,
  ListTree,
  MessageSquare,
  Palette,
  RotateCcw,
  Star,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type BacklinksMode, refreshPageExtras, usePageExtras } from "../wiki/use-page-extras";
import {
  ALIGN_LABELS,
  COLOR_LABELS,
  FONT_LABELS,
  PageStyleSample,
  SPACING_LABELS,
  Segmented,
  announcePageStyle,
} from "./page-style-menu";
import { useWorkspace } from "./providers";

export type LayoutPanelPage = {
  id: string;
  kind: "page" | "database";
  font: "default" | "serif" | "mono";
  databaseId: string | null;
  hasCover: boolean;
  coverImage: string | null;
  coverGradient: string | null;
  hasIcon: boolean;
  hasDescription: boolean;
};

type Extra = { fullWidth?: boolean; smallText?: boolean };

const SAVE_DELAY = 400;

const MODULE_META: Record<PageModule, { label: string; icon: ReactNode }> = {
  verification: { label: "Verification", icon: <BadgeCheck size={16} /> },
  backlinks: { label: "Backlinks", icon: <Link2 size={16} /> },
  properties: { label: "Properties", icon: <List size={16} /> },
  discussion: { label: "Comments", icon: <MessageSquare size={16} /> },
  toc: { label: "Table of contents", icon: <ListTree size={16} /> },
  content: { label: "Page content", icon: <FileText size={16} /> },
  subpages: { label: "Sub-pages", icon: <Layers size={16} /> },
  byline: { label: "Created and edited", icon: <Clock size={16} /> },
};

const HEADING_STYLE_LABELS: Record<HeadingStyle, string> = {
  auto: "From theme",
  plain: "Plain",
  underline: "Underlined",
  mark: "Short bar",
  color: "Accent color",
};
const CALLOUT_LABELS: Record<CalloutStyle, string> = {
  auto: "From theme",
  filled: "Filled",
  outline: "Outlined",
  bar: "Side bar",
};
const DIVIDER_LABELS: Record<DividerStyle, string> = {
  auto: "From theme",
  thin: "Thin",
  bold: "Bold",
  dashed: "Dashed",
  dotted: "Dotted",
};
const LINK_LABELS: Record<LinkStyle, string> = {
  auto: "From theme",
  underline: "Underlined",
  color: "Accent color",
  quiet: "Underline on hover",
};
const COVER_LABELS: Record<CoverHeight, string> = {
  short: "Short",
  medium: "Medium",
  tall: "Tall",
  hero: "Hero",
};
const WIDTH_LABELS: Record<ResolvedPageWidth, string> = {
  narrow: "Narrow",
  default: "Default",
  wide: "Wide",
  full: "Full width",
};
const WEIGHT_LABELS: Record<TitleWeight, string> = {
  bold: "Bold",
  semibold: "Semibold",
  regular: "Regular",
};
const SHAPE_LABELS: Record<IconShape, string> = {
  square: "Square",
  rounded: "Rounded",
  circle: "Circle",
};

const choices = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

function HeaderThumb({ kind }: { kind: PageHeader }) {
  const muted = { fill: "currentColor", opacity: 0.28 };
  const line = { fill: "currentColor", opacity: 0.75 };
  const faint = { fill: "currentColor", opacity: 0.38 };
  return (
    <svg viewBox="0 0 40 28" className="easel-header-thumb" aria-hidden>
      {kind === "classic" ? (
        <>
          <rect x="0" y="0" width="40" height="9" rx="2" {...muted} />
          <rect x="5" y="6" width="7" height="7" rx="1.5" {...line} />
          <rect x="5" y="16" width="20" height="3" rx="1" {...line} />
          <rect x="5" y="22" width="28" height="1.6" rx="0.8" {...faint} />
        </>
      ) : kind === "centered" ? (
        <>
          <rect x="0" y="0" width="40" height="9" rx="2" {...muted} />
          <rect x="16.5" y="6" width="7" height="7" rx="1.5" {...line} />
          <rect x="10" y="16" width="20" height="3" rx="1" {...line} />
          <rect x="7" y="22" width="26" height="1.6" rx="0.8" {...faint} />
        </>
      ) : kind === "compact" ? (
        <>
          <rect x="0" y="0" width="40" height="6" rx="2" {...muted} />
          <rect x="5" y="10" width="4" height="4" rx="1" {...line} />
          <rect x="11" y="10.5" width="16" height="3" rx="1" {...line} />
          <rect x="5" y="18" width="30" height="1.6" rx="0.8" {...faint} />
          <rect x="5" y="22" width="24" height="1.6" rx="0.8" {...faint} />
        </>
      ) : kind === "banner" ? (
        <>
          <rect x="0" y="0" width="40" height="19" rx="2" fill="currentColor" opacity="0.42" />
          <rect x="5" y="7" width="6" height="6" rx="1.5" fill="var(--bg-primary)" opacity="0.95" />
          <rect
            x="5"
            y="14.5"
            width="20"
            height="2.6"
            rx="1"
            fill="var(--bg-primary)"
            opacity="0.95"
          />
          <rect x="5" y="23" width="28" height="1.6" rx="0.8" {...faint} />
        </>
      ) : (
        <>
          <rect x="5" y="6" width="15" height="2.6" rx="1" {...line} />
          <rect x="5" y="13" width="30" height="1.6" rx="0.8" {...faint} />
          <rect x="5" y="17" width="26" height="1.6" rx="0.8" {...faint} />
          <rect x="5" y="21" width="28" height="1.6" rx="0.8" {...faint} />
        </>
      )}
    </svg>
  );
}

function ColorDots({
  value,
  onChange,
  label,
  swatch,
}: {
  value: NotionColor;
  onChange: (color: NotionColor) => void;
  label: string;
  swatch: (color: NotionColor) => React.CSSProperties;
}) {
  return (
    <div className="grid grid-cols-10 gap-1 px-2 pb-1.5" role="radiogroup" aria-label={label}>
      {notionColors.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color === "default" ? "None" : COLOR_LABELS[color]}
          title={color === "default" ? "None" : COLOR_LABELS[color]}
          onClick={() => onChange(color)}
          className={cn(
            "easel-hover flex aspect-square items-center justify-center rounded-full border",
            value === color
              ? "border-[var(--text-primary)]"
              : "border-transparent hover:border-[var(--border-strong)]",
          )}
        >
          <span className="h-[16px] w-[16px] rounded-full" style={swatch(color)} />
        </button>
      ))}
    </div>
  );
}

function MiniChoice<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="easel-hover flex h-6 shrink-0 items-center gap-0.5 rounded-[4px] px-1.5 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        >
          {options.find((o) => o.value === value)?.label}
          <ChevronDown size={12} />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[150px]">
        {options.map((o) => (
          <MenuItem key={o.value} onSelect={() => onChange(o.value)}>
            <span className="flex items-center justify-between gap-3">
              {o.label}
              {o.value === value ? (
                <Check size={14} className="text-[var(--text-secondary)]" />
              ) : null}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function ModuleRow({
  id,
  on,
  fixed,
  onToggle,
  trailing,
  hint,
}: {
  id: PageModule;
  on: boolean;
  fixed?: boolean;
  onToggle: () => void;
  trailing?: ReactNode;
  hint?: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const meta = MODULE_META[id];
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        rowClass,
        "group/module cursor-default gap-1.5 pl-0.5 pr-1",
        fixed && "bg-[var(--bg-hover)] hover:bg-[var(--bg-hover)]",
        isDragging && "relative z-10 bg-[var(--bg-primary)] shadow-[var(--shadow-popover)]",
      )}
    >
      <button
        type="button"
        aria-label={`Move ${meta.label}`}
        className="flex h-6 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-[4px] text-[var(--text-quaternary)] hover:text-[var(--text-secondary)] active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} />
      </button>
      <span
        className={cn(
          "flex w-4 shrink-0 items-center justify-center",
          on ? "text-[var(--text-secondary)]" : "text-[var(--text-quaternary)]",
        )}
      >
        {meta.icon}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
        )}
        title={hint}
      >
        {meta.label}
      </span>
      {on ? trailing : null}
      {fixed ? null : (
        <button
          type="button"
          aria-label={on ? `Hide ${meta.label}` : `Show ${meta.label}`}
          aria-pressed={on}
          onClick={onToggle}
          className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        >
          {on ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
      )}
    </div>
  );
}

function sampleCover(page: LayoutPanelPage): Promise<[number, number, number]> {
  if (page.coverGradient) {
    const css = GRADIENTS.find((g) => g.id === page.coverGradient)?.css ?? "";
    const stops = [...css.matchAll(/#([0-9a-f]{6})/gi)].map(
      (m) =>
        [0, 2, 4].map((i) => Number.parseInt(m[1]!.slice(i, i + 2), 16)) as [
          number,
          number,
          number,
        ],
    );
    const vivid = stops.sort(
      (a, b) => Math.max(...b) - Math.min(...b) - (Math.max(...a) - Math.min(...a)),
    );
    return vivid[0] ? Promise.resolve(vivid[0]) : Promise.reject(new Error("No colours"));
  }
  return new Promise((resolve, reject) => {
    if (!page.coverImage) return reject(new Error("No cover"));
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("No canvas"));
        ctx.drawImage(image, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);
        let r = 0;
        let g = 0;
        let b = 0;
        let weight = 0;
        for (let i = 0; i < data.length; i += 4) {
          const pr = data[i]!;
          const pg = data[i + 1]!;
          const pb = data[i + 2]!;
          const w = Math.max(pr, pg, pb) - Math.min(pr, pg, pb) + 1;
          r += pr * w;
          g += pg * w;
          b += pb * w;
          weight += w;
        }
        resolve([r / weight, g / weight, b / weight]);
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error("Could not load the cover"));
    image.src = page.coverImage;
  });
}

export function PageLayoutPanel({
  page,
  style: initial,
  fullWidth: initialFullWidth,
  smallText: initialSmallText,
  onClose,
}: {
  page: LayoutPanelPage;
  style: PageStyle;
  fullWidth: boolean;
  smallText: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useWorkspace();
  const mobile = useIsMobile();
  const admin = user.role === "owner" || user.role === "admin";
  const [tab, setTab] = useState<"layout" | "style">("layout");
  const [style, setStyle] = useState(initial);
  const [fullWidth, setFullWidth] = useState(initialFullWidth);
  const [smallText, setSmallText] = useState(initialSmallText);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [hasDefault, setHasDefault] = useState(false);
  const { extras } = usePageExtras(page.id);
  const [backlinks, setBacklinks] = useState<BacklinksMode | null>(null);
  const pending = useRef<{ style?: PageStyle; extra: Extra; timer: number | null; dirty: boolean }>(
    { extra: {}, timer: null, dirty: false },
  );
  const saved = useRef({
    style: initial,
    fullWidth: initialFullWidth,
    smallText: initialSmallText,
  });
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setBacklinks(extras.backlinksMode), [extras.backlinksMode]);

  useEffect(() => {
    if (!admin) return;
    apiGet<{ workspace: { settingsJson?: { defaultPageStyle?: unknown } } }>("/api/workspace")
      .then((r) => setHasDefault(!!r.workspace.settingsJson?.defaultPageStyle))
      .catch(() => {});
  }, [admin]);

  const flush = useCallback(async () => {
    const state = pending.current;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = null;
    if (!state.dirty) return;
    state.dirty = false;
    const body: Record<string, unknown> = { ...state.extra };
    const nextStyle = state.style;
    if (nextStyle) body.style = compactPageStyle(nextStyle);
    state.extra = {};
    state.style = undefined;
    try {
      await apiPatch(`/api/pages/${page.id}`, body);
      saved.current = {
        style: nextStyle ?? saved.current.style,
        fullWidth: (body.fullWidth as boolean | undefined) ?? saved.current.fullWidth,
        smallText: (body.smallText as boolean | undefined) ?? saved.current.smallText,
      };
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not save the change", {
        tone: "error",
      });
      const back = saved.current;
      setStyle(back.style);
      setFullWidth(back.fullWidth);
      setSmallText(back.smallText);
      announcePageStyle(page.id, back.style, {
        fullWidth: back.fullWidth,
        smallText: back.smallText,
      });
    }
  }, [page.id, toast]);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(
    () => () => {
      void flushRef.current().then(() => router.refresh());
    },
    [],
  );

  const commit = (next: PageStyle, extra: Extra = {}) => {
    setStyle(next);
    if (extra.fullWidth !== undefined) setFullWidth(extra.fullWidth);
    if (extra.smallText !== undefined) setSmallText(extra.smallText);
    announcePageStyle(page.id, next, extra);
    const state = pending.current;
    state.style = next;
    state.extra = { ...state.extra, ...extra };
    state.dirty = true;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => void flushRef.current(), SAVE_DELAY);
  };

  const set = <K extends keyof PageStyle>(key: K, value: PageStyle[K]) =>
    commit({ ...style, [key]: value });

  const close = () => {
    if (mobile) return onClose();
    setClosing(true);
    window.setTimeout(onClose, 90);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[role='menu']")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const header = effectiveHeader(style, page.hasCover && !style.coverHidden);
  const width = resolvePageWidth(style, fullWidth);
  const textSize = smallText ? "small" : style.textSize;
  const iconPosition = resolvedIconPosition(style);
  const isRow = !!page.databaseId;

  const setWidth = (next: ResolvedPageWidth) =>
    next === "full"
      ? commit({ ...style, width: "default" }, { fullWidth: true })
      : commit({ ...style, width: next }, { fullWidth: false });

  const setTextSize = (next: "small" | "default" | "large") =>
    commit(
      { ...style, textSize: next === "large" ? "large" : "default" },
      { smallText: next === "small" },
    );

  const setBacklinksMode = async (mode: BacklinksMode) => {
    const previous = backlinks;
    setBacklinks(mode);
    try {
      await apiPatch(`/api/pages/${page.id}/backlinks`, { mode });
      refreshPageExtras();
    } catch {
      setBacklinks(previous);
      toast("Could not update backlinks", { tone: "error" });
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const modules = style.modules.filter((m) => m.id !== "properties" || isRow);

  const onDragEnd = (event: DragEndEvent) => {
    const from = style.modules.findIndex((m) => m.id === event.active.id);
    const to = style.modules.findIndex((m) => m.id === event.over?.id);
    if (from < 0 || to < 0 || from === to) return;
    commit({ ...style, modules: arrayMove(style.modules, from, to) });
  };

  const toggleModule = (id: PageModule) => {
    if (id === "backlinks") {
      void setBacklinksMode(backlinks === "off" ? "popover" : "off");
      return;
    }
    const turningOff = style.modules.some((m) => m.id === id && m.on);
    commit({
      ...style,
      modules: style.modules.map((m) => (m.id === id ? { ...m, on: !m.on } : m)),
      // Switching the contents off here means off: it no longer shows by itself on long pages.
      // Switching it on clears that, so it stays on.
      ...(id === "toc" ? { tocAutoOff: turningOff } : {}),
    });
  };

  const moduleTrailing = (id: PageModule): ReactNode => {
    if (id === "toc")
      return (
        <MiniChoice
          label="Table of contents style"
          value={style.tocMode}
          options={[
            { value: "rail", label: "Floating" },
            { value: "inline", label: "In page" },
          ]}
          onChange={(v) => set("tocMode", v)}
        />
      );
    if (id === "subpages")
      return (
        <MiniChoice
          label="Sub-pages style"
          value={style.subpagesView}
          options={[
            { value: "list", label: "List" },
            { value: "grid", label: "Cards" },
          ]}
          onChange={(v) => set("subpagesView", v)}
        />
      );
    if (id === "properties")
      return (
        <MiniChoice
          label="Where properties go"
          value={style.propertiesPlacement}
          options={[
            { value: "top", label: "In page" },
            { value: "panel", label: "Side panel" },
          ]}
          onChange={(v) => set("propertiesPlacement", v)}
        />
      );
    if (id === "backlinks" && backlinks && backlinks !== "off")
      return (
        <MiniChoice
          label="Backlinks style"
          value={backlinks}
          options={[
            { value: "popover", label: "Button" },
            { value: "expanded", label: "List" },
          ]}
          onChange={(v) => void setBacklinksMode(v)}
        />
      );
    return null;
  };

  const moduleOnState = (id: PageModule, on: boolean) =>
    id === "backlinks" ? backlinks !== "off" : id === "content" ? true : on;

  const matchCover = async () => {
    try {
      const rgb = await sampleCover(page);
      commit({ ...style, accent: nearestNotionColor(rgb) });
    } catch {
      toast("Could not read the cover colours", { tone: "error" });
    }
  };

  const resetAll = () => {
    const before = { style, fullWidth, smallText };
    commit(
      { ...DEFAULT_PAGE_STYLE, modules: DEFAULT_PAGE_STYLE.modules.map((m) => ({ ...m })) },
      {
        fullWidth: false,
        smallText: false,
      },
    );
    toast("Page reset to the default look", {
      action: {
        label: "Undo",
        onClick: () =>
          commit(before.style, { fullWidth: before.fullWidth, smallText: before.smallText }),
      },
    });
  };

  const bulk = async (action: string, done: (r: { updated?: number }) => string) => {
    setBusy(action);
    try {
      await flush();
      const result = await apiPost<{ updated?: number }>(`/api/pages/${page.id}/style`, { action });
      toast(done(result), { tone: "success" });
      if (action === "save-default") setHasDefault(true);
      if (action === "clear-default") setHasDefault(false);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Something went wrong", {
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const plural = (n = 0) => `${n} ${n === 1 ? "page" : "pages"}`;

  const layoutTab = (
    <>
      <SectionLabel>Header</SectionLabel>
      <div className="px-1 pb-1">
        <LayoutGrid<PageHeader>
          label="Header layout"
          columns={3}
          value={style.header}
          options={PAGE_HEADERS.map((id) => ({
            id,
            label: HEADER_PRESETS[id].label,
            icon: <HeaderThumb kind={id} />,
          }))}
          onSelect={(id) => commit(applyHeaderPreset(style, id))}
        />
        {style.header === "banner" && header !== "banner" ? (
          <p className="px-1.5 pt-1.5 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
            {page.hasCover ? "Show the cover to see the banner." : "Add a cover to see the banner."}
          </p>
        ) : null}
      </div>

      {page.hasCover ? (
        <>
          <Divider />
          <SectionLabel>Cover</SectionLabel>
          <ToggleRow
            label="Show cover"
            checked={!style.coverHidden}
            onChange={(v) => set("coverHidden", !v)}
          />
          <ChoiceRow
            label="Height"
            value={style.coverHeight}
            options={choices(COVER_LABELS)}
            onChange={(v) => set("coverHeight", v)}
            disabled={style.coverHidden}
          />
          <ToggleRow
            label="Fade into page"
            checked={style.coverFade && header !== "banner"}
            onChange={(v) => set("coverFade", v)}
            disabled={style.coverHidden || header === "banner"}
          />
        </>
      ) : null}

      {page.hasIcon && header !== "minimal" ? (
        <>
          <Divider />
          <SectionLabel>Icon</SectionLabel>
          <Segmented
            label="Size"
            options={["small", "medium", "large"] as const}
            labels={{ small: "S", medium: "M", large: "L" }}
            value={style.iconSize}
            onChange={(v) => set("iconSize", v)}
            disabled={() => iconPosition === "inline"}
          />
          <Segmented
            label="Position"
            options={["left", "center", "inline"] as const}
            labels={{ left: "Left", center: "Center", inline: "Inline" }}
            value={iconPosition}
            onChange={(v) => set("iconPosition", v === style.titleAlign ? "auto" : v)}
            disabled={(v) =>
              v === "inline" && (style.titleAlign === "center" || header === "banner")
            }
          />
          <ChoiceRow
            label="Image shape"
            value={style.iconShape}
            options={choices(SHAPE_LABELS)}
            onChange={(v) => set("iconShape", v)}
          />
        </>
      ) : null}

      <Divider />
      <SectionLabel>Title</SectionLabel>
      <Segmented
        label="Size"
        options={["small", "default", "large"] as const}
        labels={{ small: "Small", default: "Default", large: "Large" }}
        value={style.titleSize}
        onChange={(v) => set("titleSize", v)}
      />
      <Segmented
        label="Alignment"
        options={["left", "center"] as const}
        labels={ALIGN_LABELS}
        value={style.titleAlign}
        onChange={(v) => {
          const next = setTitleAlign(style, v);
          commit(
            v === "center" && next.iconPosition === "inline"
              ? { ...next, iconPosition: "auto" }
              : next,
          );
        }}
      />
      <ChoiceRow
        label="Weight"
        value={style.titleWeight}
        options={choices(WEIGHT_LABELS)}
        onChange={(v) => set("titleWeight", v)}
      />
      <ToggleRow
        label="Show description"
        checked={!style.descriptionHidden}
        onChange={(v) => set("descriptionHidden", !v)}
      />
      <Segmented
        label="Description"
        options={["above", "below"] as const}
        labels={{ above: "Above title", below: "Below title" }}
        value={style.descriptionPosition}
        onChange={(v) => set("descriptionPosition", v)}
        disabled={() => style.descriptionHidden}
      />

      <Divider />
      <SectionLabel>Page</SectionLabel>
      <ChoiceRow label="Width" value={width} options={choices(WIDTH_LABELS)} onChange={setWidth} />
      <Segmented
        label="Content"
        options={["center", "left"] as const}
        labels={{ center: "Centered", left: "Left" }}
        value={style.contentAlign}
        onChange={(v) => set("contentAlign", v)}
        disabled={() => width === "full"}
      />

      <Divider />
      <div className="flex items-center justify-between pr-1">
        <SectionLabel>Sections</SectionLabel>
        <span className="pt-1 text-[12px] text-[var(--text-tertiary)]">Drag to reorder</span>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={modules.map((m) => m.id)} strategy={verticalListSortingStrategy}>
          <div className="relative flex flex-col">
            {modules.map((m) => (
              <ModuleRow
                key={m.id}
                id={m.id}
                on={moduleOnState(m.id, m.on)}
                fixed={m.id === "content"}
                onToggle={() => toggleModule(m.id)}
                trailing={moduleTrailing(m.id)}
                hint={
                  m.id === "verification" && !extras.verification && !extras.wiki
                    ? "Shows once the page is verified"
                    : m.id === "toc" && !m.on && !style.tocAutoOff
                      ? "Shows by itself on long pages"
                      : undefined
                }
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </>
  );

  const styleTab = (
    <>
      <div className="px-1 pt-1">
        <PageStyleSample style={style} font={page.font} />
      </div>
      <SectionLabel>Theme</SectionLabel>
      <div className="grid grid-cols-2 gap-0.5 px-1">
        {PAGE_THEMES.map((theme) => (
          <button
            key={theme}
            type="button"
            aria-pressed={style.theme === theme}
            onClick={() => commit(applyThemePreset(style, theme))}
            className={cn(
              rowClass,
              "h-[34px]",
              style.theme === theme &&
                "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1.5px_var(--accent)] hover:bg-[var(--accent-bg)]",
            )}
          >
            <span className="easel-theme-chip" {...pageStyleAttributes({ ...style, theme })}>
              <span className="pt-chip-line" />
              <span className="pt-chip-box" />
            </span>
            <span className="truncate">{THEME_PRESETS[theme].label}</span>
          </button>
        ))}
      </div>

      <div className="mt-1 flex items-center justify-between pr-1">
        <SectionLabel>Accent color</SectionLabel>
        {page.hasCover ? (
          <button
            type="button"
            onClick={() => void matchCover()}
            className="easel-hover mt-1 rounded-[4px] px-1.5 py-0.5 text-[12px] text-[var(--accent)] hover:bg-[var(--bg-hover)]"
          >
            Match cover
          </button>
        ) : null}
      </div>
      <ColorDots
        label="Accent"
        value={style.accent}
        onChange={(v) => set("accent", v)}
        swatch={(c) =>
          c === "default"
            ? { boxShadow: "inset 0 0 0 1.5px var(--border-strong)" }
            : { background: `var(--color-text-${c})` }
        }
      />
      <SectionLabel>Background</SectionLabel>
      <ColorDots
        label="Background"
        value={style.background}
        onChange={(v) => set("background", v)}
        swatch={(c) =>
          c === "default"
            ? { boxShadow: "inset 0 0 0 1.5px var(--border-strong)" }
            : {
                background: `var(--color-bg-${c})`,
                boxShadow: "inset 0 0 0 1px var(--border)",
              }
        }
      />

      <Divider />
      <SectionLabel>Text</SectionLabel>
      <Segmented
        label="Size"
        options={["small", "default", "large"] as const}
        labels={{ small: "Small", default: "Default", large: "Large" }}
        value={textSize}
        onChange={setTextSize}
      />
      <Segmented
        label="Line height"
        options={["tight", "default", "loose"] as const}
        labels={{ tight: "Tight", default: "Default", loose: "Loose" }}
        value={style.lineHeight}
        onChange={(v) => set("lineHeight", v)}
      />
      <Segmented
        label="Spacing"
        options={["compact", "default", "comfortable"] as const}
        labels={SPACING_LABELS}
        value={style.spacing}
        onChange={(v) => set("spacing", v)}
      />
      <Segmented
        label="Heading font"
        options={HEADING_FONTS}
        labels={FONT_LABELS}
        value={style.headingFont}
        onChange={(v) => set("headingFont", v)}
      />

      <Divider />
      <SectionLabel>Blocks</SectionLabel>
      <ChoiceRow
        label="Headings"
        value={style.headingStyle}
        options={choices(HEADING_STYLE_LABELS)}
        onChange={(v) => set("headingStyle", v)}
      />
      <ChoiceRow
        label="Callouts"
        value={style.calloutStyle}
        options={choices(CALLOUT_LABELS)}
        onChange={(v) => set("calloutStyle", v)}
      />
      <ChoiceRow
        label="Dividers"
        value={style.dividerStyle}
        options={choices(DIVIDER_LABELS)}
        onChange={(v) => set("dividerStyle", v)}
      />
      <ChoiceRow
        label="Links"
        value={style.linkStyle}
        options={choices(LINK_LABELS)}
        onChange={(v) => set("linkStyle", v)}
      />
      <SettingRow
        icon={<RotateCcw size={15} />}
        label="Reset appearance"
        chevron={false}
        disabled={APPEARANCE_KEYS.every((k) => style[k] === DEFAULT_PAGE_STYLE[k]) && !smallText}
        onClick={() => commit(resetKeys(style, APPEARANCE_KEYS), { smallText: false })}
      />
    </>
  );

  const pristine = isDefaultPageStyle(style) && !fullWidth && !smallText;

  const footer = (
    <div
      className={cn(
        "p-1",
        mobile
          ? "mt-1 border-t border-[var(--border)]"
          : "shrink-0 border-t border-[var(--border)]",
      )}
    >
      <SettingRow
        icon={<RotateCcw size={15} />}
        label="Reset to default"
        chevron={false}
        disabled={pristine}
        onClick={resetAll}
      />
      <SettingRow
        icon={<CopyPlus size={15} />}
        label={isRow ? "Apply to every page in this database" : "Apply to all sub-pages"}
        chevron={false}
        disabled={!!busy}
        onClick={() =>
          void bulk(isRow ? "apply-to-database" : "apply-to-subpages", (r) =>
            r.updated ? `Applied to ${plural(r.updated)}` : "No pages to update",
          )
        }
      />
      {admin && !isRow ? (
        <SettingRow
          icon={<Star size={15} />}
          label="Use as default for new pages"
          chevron={false}
          disabled={!!busy}
          onClick={() => void bulk("save-default", () => "New pages will start with this look")}
        />
      ) : null}
      {admin && !isRow && hasDefault ? (
        <SettingRow
          icon={<X size={15} />}
          label="Clear the default for new pages"
          chevron={false}
          disabled={!!busy}
          onClick={() => void bulk("clear-default", () => "New pages will start plain again")}
        />
      ) : null}
    </div>
  );

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Customize page"
      data-state={closing ? "closed" : "open"}
      className={cn("easel-layout-panel", mobile && "easel-sheet easel-sheet-grip pt-3")}
    >
      <PanelHeader title="Customize page" onClose={close} />
      <div className="px-2 pb-1.5">
        <div role="tablist" className="flex rounded-[6px] bg-[var(--bg-hover)] p-0.5">
          {(
            [
              ["layout", "Layout"],
              ["style", "Style"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "easel-hover flex h-[26px] flex-1 items-center justify-center gap-1.5 rounded-[4px] text-[13px] font-medium",
                tab === id
                  ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              {id === "style" ? <Palette size={14} /> : null}
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="easel-scroll easel-touch-scroll min-h-0 flex-1 overflow-y-auto px-1 pb-1">
        {tab === "layout" ? layoutTab : styleTab}
        {mobile ? footer : null}
      </div>
      {mobile ? null : footer}
    </div>
  );
}
