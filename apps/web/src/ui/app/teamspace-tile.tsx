"use client";

import { workspacePath } from "@/lib/paths";
import type { TeamspaceColor } from "@/lib/teamspace-settings";
import { TeamspaceIconDisplay } from "../emoji-picker";

export const teamspaceColorVars = (color: TeamspaceColor | null | undefined) =>
  (color
    ? { "--ts-bg": `var(--color-bg-${color})`, "--ts-fg": `var(--color-text-${color})` }
    : {}) as React.CSSProperties;

/** Where the teamspace's name leads: its landing page when one is set, else its home. */
export const teamspaceHref = (slug: string, ts: { id: string; landingPageId?: string | null }) =>
  ts.landingPageId ? `/${ts.landingPageId}` : workspacePath(slug, `teamspaces/${ts.id}`);

/** A teamspace's icon, or its initial on a tinted tile when it has none. */
export function TeamspaceTile({
  name,
  icon,
  color,
  size = 20,
}: {
  name: string;
  icon: string | null;
  color?: TeamspaceColor | null;
  size?: number;
}) {
  const tinted = !icon || !!color;
  return (
    <span
      className="easel-ts-tile"
      data-tinted={tinted || undefined}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.55),
        ...teamspaceColorVars(color),
      }}
      aria-hidden
    >
      {icon ? (
        <TeamspaceIconDisplay icon={icon} size={Math.round(size * (color ? 0.7 : 0.85))} />
      ) : (
        (name.trim().slice(0, 1) || "?").toUpperCase()
      )}
    </span>
  );
}
