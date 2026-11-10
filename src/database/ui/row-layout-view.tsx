"use client";

import { cn } from "@/lib/cn";
import { type ReactNode, useState } from "react";
import { type RowLayout, type RowLayoutSection, sectionLabel } from "../row-layout";

/**
 * Lays out a row page from a normalized `RowLayout`. Property groups come from `group`, the page
 * body from `content` and the inline comments from `discussion`, so the same arrangement drives
 * real pages, the row peek and the layout editor's preview.
 *
 * Every section stays mounted in both structures (tabs only hide the inactive ones), and the
 * root keeps one shape, so the editor inside `content` never remounts when the layout loads,
 * changes or the reader switches tabs.
 */
export function RowLayoutView({
  layout,
  group,
  content,
  discussion,
  className,
}: {
  layout: RowLayout;
  group: (propertyIds: string[], section: RowLayoutSection | null) => ReactNode;
  content: ReactNode;
  discussion?: ReactNode;
  className?: string;
}) {
  const [tab, setTab] = useState<string | null>(null);
  const tabbed = layout.structure === "tabbed" && layout.sections.length > 1;
  const activeTab =
    tabbed && layout.sections.some((s) => s.id === tab) ? tab : (layout.sections[0]?.id ?? null);
  const firstGroup = layout.sections.find((s) => s.type === "properties");
  let groupIndex = -1;

  const body = (section: RowLayoutSection): ReactNode => {
    if (section.type === "content") return content;
    if (section.type === "discussion") return discussion ?? null;
    if (!section.propertyIds.length && section !== firstGroup) return null;
    return (
      <>
        {section.title && !tabbed ? (
          <h3 className="mb-1 px-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            {section.title}
          </h3>
        ) : null}
        {group(section.propertyIds, section)}
      </>
    );
  };

  return (
    <div
      className={cn(
        layout.panel.length && "flex flex-wrap items-start gap-x-10 gap-y-6",
        className,
      )}
    >
      <div className={layout.panel.length ? "min-w-0 flex-1 basis-[420px]" : "min-w-0"}>
        {tabbed ? (
          <div
            role="tablist"
            aria-label="Page sections"
            className="mb-4 flex flex-wrap gap-1 border-b border-[var(--border)] pb-2"
          >
            {layout.sections.map((section) => {
              if (section.type === "properties") groupIndex++;
              const selected = section.id === activeTab;
              return (
                <button
                  key={section.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(section.id)}
                  className={cn(
                    "easel-hover h-7 rounded-full px-3 text-[13px] font-medium",
                    selected
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
                      : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
                  )}
                >
                  {sectionLabel(section, groupIndex)}
                </button>
              );
            })}
          </div>
        ) : null}
        {layout.sections.map((section) => {
          const inner = body(section);
          if (inner === null && section.type !== "content") return null;
          const hidden = tabbed && section.id !== activeTab;
          return (
            <div
              key={section.id}
              role={tabbed ? "tabpanel" : undefined}
              hidden={hidden}
              className={section.type === "content" ? undefined : "mb-6"}
            >
              {inner}
            </div>
          );
        })}
      </div>
      {layout.panel.length ? (
        <aside className="w-full shrink-0 sm:w-[260px]">{group(layout.panel, null)}</aside>
      ) : null}
    </div>
  );
}
