"use client";

import { teamspaceIconToValue, teamspaceValueToString } from "@/ui/emoji-picker";
import { Icon } from "@/ui/icon";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import type { ViewDTO } from "../types";
import { layoutIcons } from "./layout-meta";

const ICON_NAME = /^[A-Za-z][A-Za-z0-9-]*$/;

export const viewIconValue = (icon: string | null | undefined): PageIconValue =>
  icon ? teamspaceIconToValue(ICON_NAME.test(icon) ? `lucide:${icon}` : icon) : null;

export const viewIconString = (icon: PageIconValue): string | null =>
  teamspaceValueToString(icon ?? null);

export function ViewIcon({
  view,
  size = 16,
  className,
}: {
  view: Pick<ViewDTO, "icon" | "layout">;
  size?: number;
  className?: string;
}) {
  const custom = viewIconValue(view.icon);
  if (custom?.type === "lucide")
    return (
      <Icon
        name={custom.name}
        glyph="solid"
        size={size}
        className={className}
        style={
          custom.color && custom.color !== "default"
            ? { color: `var(--color-text-${custom.color})` }
            : undefined
        }
      />
    );
  if (custom) return <PageIcon icon={custom} size={size} className={className} />;
  return <Icon name={layoutIcons[view.layout] ?? "Table2"} size={size} className={className} />;
}
