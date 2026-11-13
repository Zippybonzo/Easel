import { starterPageCard } from "@/server/onboarding/starter";
import type { ReactNode } from "react";
import { PageLink } from "../app/page-link";
import { SketchDefsOnce } from "../marketing/sketch-defs-once";
import { PageIcon } from "../page-icon";
import { ChecklistEaselArt } from "./illustrations";

const parse = (value: string | null) => {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/**
 * Home's "Recently visited" for a brand-new member: their Getting started page as the first
 * card, the obvious next step. A server component; renders `children` (the usual empty state)
 * when the member has no starter page here, or has moved it to the trash.
 */
export async function StarterCard({
  userId,
  workspaceId,
  children,
}: {
  userId: string;
  workspaceId: string;
  children?: ReactNode;
}) {
  const page = await starterPageCard(userId, workspaceId);
  if (!page) return <>{children}</>;
  const icon = parse(page.icon_json);
  const title = page.title || "Getting started";
  return (
    <div className="pb-3 pt-1">
      <SketchDefsOnce />
      <PageLink
        intent={{ id: page.id, title, icon, kind: "page" }}
        className="group flex w-[232px] max-w-full flex-col overflow-hidden rounded-[12px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)] focus-visible:outline-offset-2"
      >
        <span className="flex h-[96px] items-center justify-center bg-[var(--bg-secondary)]">
          <ChecklistEaselArt className="h-[84px] w-auto" />
        </span>
        <span className="flex flex-col gap-0.5 px-4 pb-3 pt-2.5">
          <span className="text-[12px] font-medium leading-4 text-[var(--text-secondary)]">
            Start here
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold leading-5">
            <PageIcon icon={icon} size={16} />
            <span className="truncate">{title}</span>
          </span>
          <span className="text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
            The basics, one step at a time. Only you can see it.
          </span>
        </span>
      </PageLink>
    </div>
  );
}
