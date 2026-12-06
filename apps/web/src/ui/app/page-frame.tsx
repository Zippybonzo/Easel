import { cn } from "@/lib/cn";
import {
  type PageStyle,
  effectiveHeader,
  pageLayoutAttributes,
  pageStyleAttributes,
  resolvePageWidth,
  resolvedIconPosition,
} from "@/lib/page-style-core";
import { type CSSProperties, type ReactNode, type Ref, forwardRef } from "react";
import { ICON_PIXELS, PAGE_COLUMN_CLASS, pageColumnStyle } from "./page-layout";

export type PageFrameShape = {
  style: PageStyle;
  hasCover: boolean;
  hasIcon: boolean;
  fullWidth: boolean;
  kind?: "page" | "database";
};

/** How the header draws the icon, if at all: above the title, beside it, or not. */
export function iconSlot(shape: PageFrameShape): "block" | "inline" | null {
  if (!shape.hasIcon) return null;
  const header = effectiveHeader(shape.style, shape.hasCover);
  if (header === "minimal" && shape.kind !== "database") return null;
  return resolvedIconPosition(shape.style) === "inline" ? "inline" : "block";
}

export const pageIconPixels = (style: PageStyle) => ICON_PIXELS[style.iconSize];

/** Geometry the page, its skeleton, history and the published copy all share. */
export function pageFrameAttributes(shape: PageFrameShape) {
  const layout = pageLayoutAttributes(shape.style, {
    hasCover: shape.hasCover,
    hasIcon: iconSlot(shape) === "block",
    fullWidth: shape.fullWidth || shape.kind === "database",
  });
  return { ...pageStyleAttributes(shape.style), ...layout };
}

export function pageFrameColumnStyle(shape: PageFrameShape, extra = 0): CSSProperties {
  const width = shape.kind === "database" ? "full" : resolvePageWidth(shape.style, shape.fullWidth);
  const base = pageColumnStyle(width);
  if (!extra || base.maxWidth === "none") return base;
  return { maxWidth: `calc(${base.maxWidth} + ${extra}px)` };
}

type PageFrameProps = PageFrameShape & {
  cover?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  rail?: ReactNode;
  className?: string;
  headClassName?: string;
  headRef?: Ref<HTMLDivElement>;
  /** Extra room beside the content, for a details panel. */
  mainExtraWidth?: number;
  mainClassName?: string;
  /** The live page tucks its cover under the translucent top bar; history and print do not. */
  underTopbar?: boolean;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">;

export const PageFrame = forwardRef<HTMLElement, PageFrameProps>(function PageFrame(
  {
    style,
    hasCover,
    hasIcon,
    fullWidth,
    kind = "page",
    cover,
    icon,
    actions,
    title,
    description,
    children,
    rail,
    className,
    headClassName,
    headRef,
    mainExtraWidth = 0,
    mainClassName,
    underTopbar = true,
    ...rest
  },
  ref,
) {
  const shape = { style, hasCover, hasIcon, fullWidth, kind };
  const slot = iconSlot(shape);
  const above = style.descriptionPosition === "above";
  const columnStyle = pageFrameColumnStyle(shape);

  return (
    <article
      ref={ref}
      {...rest}
      className={cn(
        "easel-page relative pb-32",
        hasCover && underTopbar && "-mt-[var(--topbar-height)]",
        className,
      )}
      data-under-topbar={underTopbar ? undefined : "false"}
      {...pageFrameAttributes(shape)}
    >
      {hasCover ? cover : null}
      <div
        ref={headRef}
        className={cn("easel-page-head group/page", PAGE_COLUMN_CLASS, headClassName)}
        style={columnStyle}
      >
        <div className="easel-page-header flex flex-col">
          {slot === "block" && icon ? (
            <div className="easel-page-icon relative z-[1] w-fit">{icon}</div>
          ) : null}
          {actions}
          {above ? description : null}
          <div className="easel-page-titlebar mt-1 flex w-full min-w-0 items-start">
            {slot === "inline" && icon ? (
              <span className="easel-page-inline-icon relative z-[1] shrink-0">{icon}</span>
            ) : null}
            {title}
          </div>
          {above ? null : description}
          <div className="mb-2" />
        </div>
      </div>
      <div
        className={cn("easel-page-main", PAGE_COLUMN_CLASS, mainClassName)}
        style={pageFrameColumnStyle(shape, mainExtraWidth)}
      >
        {children}
      </div>
      {rail}
    </article>
  );
});

export const PAGE_TITLE_TEXT_CLASS =
  "easel-page-title min-w-0 flex-1 text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em]";

export const PAGE_DESCRIPTION_CLASS =
  "easel-page-description mt-1 w-full text-[14px] leading-[20px] text-[var(--text-secondary)]";

export const PAGE_ACTIONS_CLASS = "easel-page-actions mt-2 flex min-h-[28px] items-center gap-1";
