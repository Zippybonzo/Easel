"use client";

import { cn } from "@/lib/cn";
import { type NotionColor, notionColors } from "@/lib/colors";
import { apiPatch } from "@/lib/fetcher";
import {
  APPEARANCE_KEYS,
  BLOCK_SPACINGS,
  type BlockSpacing,
  DEFAULT_PAGE_STYLE,
  HEADING_FONTS,
  type HeadingFont,
  PAGE_STYLE_EVENT,
  PAGE_THEMES,
  type PageStyle,
  type PageStyleEventDetail,
  type PageTheme,
  THEME_PRESETS,
  TITLE_ALIGNS,
  type TitleAlign,
  applyThemePreset,
  isDefaultPageStyle,
  pageStyleAttributes,
  resetKeys,
  setTitleAlign,
} from "@/lib/page-style-core";
import { Check, Palette, RotateCcw } from "@/ui/icons";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { MenuSub, MenuSubContent, MenuSubTrigger, menuItemClass } from "../menu";

export const COLOR_LABELS: Record<NotionColor, string> = {
  default: "No accent",
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

export const FONT_LABELS: Record<HeadingFont, string> = {
  default: "Page",
  sans: "Sans",
  serif: "Serif",
  mono: "Mono",
};

export const SPACING_LABELS: Record<BlockSpacing, string> = {
  compact: "Compact",
  default: "Default",
  comfortable: "Roomy",
};

export const ALIGN_LABELS: Record<TitleAlign, string> = { left: "Left", center: "Center" };

const pickAppearance = (style: PageStyle): Partial<PageStyle> => {
  const out: Record<string, unknown> = { titleAlign: style.titleAlign };
  for (const key of APPEARANCE_KEYS) out[key] = style[key];
  return out as Partial<PageStyle>;
};

export function announcePageStyle(
  pageId: string,
  style: PageStyle,
  extra: { fullWidth?: boolean; smallText?: boolean } = {},
) {
  window.dispatchEvent(
    new CustomEvent<PageStyleEventDetail>(PAGE_STYLE_EVENT, {
      detail: { pageId, style, ...extra },
    }),
  );
}

/** A miniature page rendered with the same theme rules as the editor. */
export function PageStyleSample({
  style,
  font = "default",
  className,
}: {
  style: PageStyle;
  font?: "default" | "serif" | "mono";
  className?: string;
}) {
  return (
    <div
      className={cn("easel-theme-sample", className)}
      {...pageStyleAttributes(style)}
      data-font={font}
      aria-hidden
    >
      <div className="pt-sample-page">
        <div className="pt-sample-title">Reading notes</div>
        <div className="pt-sample-h" data-content-type="heading">
          This week
        </div>
        <p className="pt-sample-p">
          Read two chapters and <span className="pt-sample-link">share a summary</span>.
        </p>
        <div className="pt-sample-row" data-content-type="bulletListItem">
          <span className="pt-sample-bullet" />
          Draft the outline
        </div>
        <div className="pt-sample-row" data-content-type="checkListItem">
          <span className="pt-sample-check" />
          Book the study room
        </div>
        <div className="pt-callout" data-color="yellow">
          <span className="pt-sample-emoji">💡</span>
          <span>Bring the slides on Friday</span>
        </div>
        <div className="pt-sample-quote" data-content-type="quote">
          Small steps every day.
        </div>
        <div className="pt-sample-divider" data-content-type="divider">
          <hr />
        </div>
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  labels,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly T[];
  labels: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  disabled?: (value: T) => boolean;
}) {
  return (
    <div className="flex min-h-[30px] items-center justify-between gap-3 px-2">
      <span className="shrink-0 text-[14px] text-[var(--text-primary)]">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex rounded-[4px] bg-[var(--bg-hover)] p-0.5"
      >
        {options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={value === option}
            disabled={disabled?.(option)}
            onClick={() => onChange(option)}
            className={cn(
              "easel-hover h-[22px] rounded-[4px] px-2 text-[12px] font-medium disabled:pointer-events-none disabled:opacity-40",
              value === option
                ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {labels[option]}
          </button>
        ))}
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
      {children}
    </div>
  );
}

export function PageStyleMenu({
  pageId,
  style: initial,
  font,
}: {
  pageId: string;
  style: PageStyle;
  font: "default" | "serif" | "mono";
}) {
  const router = useRouter();
  const [style, setStyle] = useState<PageStyle>(initial);
  const [hovered, setHovered] = useState<PageTheme | null>(null);

  useEffect(() => setStyle(initial), [JSON.stringify(initial)]);

  const commit = (next: PageStyle) => {
    setStyle(next);
    announcePageStyle(pageId, next);
    void apiPatch(`/api/pages/${pageId}`, { style: isDefaultPageStyle(next) ? null : next })
      .then(() => router.refresh())
      .catch(() => {
        setStyle(initial);
        announcePageStyle(pageId, initial);
      });
  };

  const set = <K extends keyof PageStyle>(key: K, value: PageStyle[K]) =>
    commit(
      key === "titleAlign" ? setTitleAlign(style, value as TitleAlign) : { ...style, [key]: value },
    );

  const preview = hovered ? applyThemePreset(style, hovered) : style;

  return (
    <MenuSub>
      <MenuSubTrigger icon={<Palette size={15} />}>
        <span className="flex items-center justify-between gap-2">
          Theme
          <span className="text-[12px] text-[var(--text-tertiary)]">
            {THEME_PRESETS[style.theme].label}
          </span>
        </span>
      </MenuSubTrigger>
      <MenuSubContent className="w-[300px]">
        <div className="px-1 pb-1 pt-1">
          <PageStyleSample style={preview} font={font} />
        </div>
        <SectionLabel>Theme</SectionLabel>
        {PAGE_THEMES.map((theme) => (
          <DropdownMenu.Item
            key={theme}
            className={cn(menuItemClass, "text-[var(--text-primary)]")}
            onSelect={(e) => {
              e.preventDefault();
              commit(applyThemePreset(style, theme));
            }}
            onPointerEnter={() => setHovered(theme)}
            onPointerLeave={() => setHovered(null)}
            onFocus={() => setHovered(theme)}
            onBlur={() => setHovered(null)}
          >
            <span className="easel-theme-chip" {...pageStyleAttributes({ ...style, theme })}>
              <span className="pt-chip-line" />
              <span className="pt-chip-box" />
            </span>
            <span className="min-w-0 flex-1 py-1">
              <span className="block truncate">{THEME_PRESETS[theme].label}</span>
              <span className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {THEME_PRESETS[theme].description}
              </span>
            </span>
            {style.theme === theme ? (
              <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
            ) : null}
          </DropdownMenu.Item>
        ))}
        <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />
        <SectionLabel>Accent color</SectionLabel>
        <div className="grid grid-cols-10 gap-1 px-2 pb-1.5" role="radiogroup" aria-label="Accent">
          {notionColors.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={style.accent === color}
              aria-label={COLOR_LABELS[color]}
              title={COLOR_LABELS[color]}
              onClick={() => set("accent", color)}
              className={cn(
                "easel-hover flex aspect-square items-center justify-center rounded-full border",
                style.accent === color
                  ? "border-[var(--text-primary)]"
                  : "border-transparent hover:border-[var(--border-strong)]",
              )}
            >
              <span
                className="h-[16px] w-[16px] rounded-full"
                style={
                  color === "default"
                    ? { boxShadow: "inset 0 0 0 1.5px var(--border-strong)" }
                    : { background: `var(--color-text-${color})` }
                }
              />
            </button>
          ))}
        </div>
        <Segmented
          label="Headings"
          options={HEADING_FONTS}
          labels={FONT_LABELS}
          value={style.headingFont}
          onChange={(v) => set("headingFont", v)}
        />
        <Segmented
          label="Spacing"
          options={BLOCK_SPACINGS}
          labels={SPACING_LABELS}
          value={style.spacing}
          onChange={(v) => set("spacing", v)}
        />
        <Segmented
          label="Title"
          options={TITLE_ALIGNS}
          labels={ALIGN_LABELS}
          value={style.titleAlign}
          onChange={(v) => set("titleAlign", v)}
        />
        <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />
        <DropdownMenu.Item
          className={cn(menuItemClass, "text-[var(--text-primary)]")}
          disabled={isDefaultPageStyle({ ...DEFAULT_PAGE_STYLE, ...pickAppearance(style) })}
          onSelect={(e) => {
            e.preventDefault();
            commit(setTitleAlign(resetKeys(style, APPEARANCE_KEYS), "left"));
          }}
        >
          <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
            <RotateCcw size={15} />
          </span>
          <span className="py-1">Reset theme</span>
        </DropdownMenu.Item>
      </MenuSubContent>
    </MenuSub>
  );
}
