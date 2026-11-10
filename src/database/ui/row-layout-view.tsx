"use client";

import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import type { RowLayout, RowLayoutSection } from "../row-layout";

/**
 * Lays out a row page from a normalized `RowLayout`. Property groups come from `group`, the page
 * body from `content`, so the same arrangement drives real pages, the row peek and the
 * customizer's preview.
 */
export function RowLayoutView({
  layout,
  group,
  content,
  className,
}: {
  layout: RowLayout;
  group: (propertyIds: string[], section: RowLayoutSection | null) => ReactNode;
  content: ReactNode;
  className?: string;
}) {
  const firstGroup = layout.sections.find((s) => s.type === "properties");
  // One root with the same shape whether or not there is a panel, so the page body (usually the
  // editor) keeps its place in the tree when the layout loads or changes.
  return (
    <div
      className={cn(
        layout.panel.length && "flex flex-wrap items-start gap-x-10 gap-y-6",
        className,
      )}
    >
      <div className={layout.panel.length ? "min-w-0 flex-1 basis-[420px]" : "min-w-0"}>
        {layout.sections.map((section) =>
          section.type === "content" ? (
            <div key={section.id}>{content}</div>
          ) : section.propertyIds.length || section === firstGroup ? (
            <div key={section.id} className="mb-6">
              {section.title ? (
                <h3 className="mb-1 px-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
                  {section.title}
                </h3>
              ) : null}
              {group(section.propertyIds, section)}
            </div>
          ) : null,
        )}
      </div>
      {layout.panel.length ? (
        <aside className="w-full shrink-0 sm:w-[260px]">{group(layout.panel, null)}</aside>
      ) : null}
    </div>
  );
}
