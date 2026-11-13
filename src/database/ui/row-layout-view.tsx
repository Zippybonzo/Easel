"use client";

import { cn } from "@/lib/cn";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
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
  const idBase = useId();
  const tabId = (id: string) => `${idBase}-tab-${id}`;
  const panelId = (id: string) => `${idBase}-panel-${id}`;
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
          <h3 className="mb-1 px-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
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
            className="mb-4 flex flex-wrap gap-0.5 border-b border-[var(--border)] pb-2"
            onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
              // Arrow keys, Home and End move between tabs; Tab moves on to the open panel.
              const ids = layout.sections.map((s) => s.id);
              const at = ids.indexOf(activeTab ?? "");
              const next =
                event.key === "ArrowRight"
                  ? ids[(at + 1) % ids.length]
                  : event.key === "ArrowLeft"
                    ? ids[(at - 1 + ids.length) % ids.length]
                    : event.key === "Home"
                      ? ids[0]
                      : event.key === "End"
                        ? ids[ids.length - 1]
                        : undefined;
              if (!next) return;
              event.preventDefault();
              setTab(next);
              document.getElementById(tabId(next))?.focus();
            }}
          >
            {layout.sections.map((section) => {
              if (section.type === "properties") groupIndex++;
              const selected = section.id === activeTab;
              const label = sectionLabel(section, groupIndex);
              return (
                <button
                  key={section.id}
                  id={tabId(section.id)}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId(section.id)}
                  tabIndex={selected ? 0 : -1}
                  title={label}
                  onClick={() => setTab(section.id)}
                  className={cn(
                    "easel-hover h-7 max-w-full truncate rounded-[8px] px-2 text-[14px] font-medium",
                    selected
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {label}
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
              id={tabbed ? panelId(section.id) : undefined}
              role={tabbed ? "tabpanel" : undefined}
              aria-labelledby={tabbed ? tabId(section.id) : undefined}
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
