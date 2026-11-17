"use client";

import { wantsContents } from "@/lib/contents-rail";
import { scrollBehavior } from "@/lib/motion";
import { ListTree } from "@/ui/icons";
import { type RefObject, useEffect, useState } from "react";

export type DocHeading = { id: string; level: number; text: string };

const HEADING_SELECTOR =
  '.easel-editor .bn-block-content:is([data-content-type="heading"], [data-content-type="toggleHeading"])';

function readHeadings(root: HTMLElement): DocHeading[] {
  const list: DocHeading[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(HEADING_SELECTOR)) {
    const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
    const text = el.textContent?.trim();
    if (!id || !text) continue;
    list.push({ id, level: Number(el.dataset.level ?? 1) || 1, text });
  }
  return list;
}

const same = (a: DocHeading[], b: DocHeading[]) =>
  a.length === b.length &&
  a.every((h, i) => h.id === b[i]!.id && h.level === b[i]!.level && h.text === b[i]!.text);

/** Headings as they appear in the rendered document, kept current while it is edited. */
export function useDocumentHeadings(rootRef: RefObject<HTMLElement | null>, enabled = true) {
  const [headings, setHeadings] = useState<DocHeading[]>([]);
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = readHeadings(root);
        setHeadings((prev) => (same(prev, next) ? prev : next));
      });
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [rootRef, enabled]);
  return headings;
}

function scrollToHeading(id: string) {
  document
    .querySelector(`[data-id="${CSS.escape(id)}"]`)
    ?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
}

function useActiveHeading(headings: DocHeading[]) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!headings.length) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let current: string | null = headings[0]!.id;
        for (const h of headings) {
          const el = document.querySelector(`[data-id="${CSS.escape(h.id)}"]`);
          if (!el) continue;
          if (el.getBoundingClientRect().top < 160) current = h.id;
          else break;
        }
        setActive(current);
      });
    };
    measure();
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", measure, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, [headings]);
  return active;
}

const indent = (level: number, min: number) => Math.min(2, level - min) * 12;

/**
 * Whether the floating contents should show by itself on this page right now: measured from
 * the page's content column against the window (see `wantsContents`), and re-measured as the
 * page grows or the window changes. Always false when not `enabled` (the person chose).
 */
export function useAutoContents(
  articleRef: RefObject<HTMLElement | null>,
  headingCount: number,
  enabled: boolean,
): boolean {
  const [showing, setShowing] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setShowing(false);
      return;
    }
    const column = articleRef.current?.querySelector<HTMLElement>(".easel-page-main");
    if (!column) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const height = column.getBoundingClientRect().height;
        setShowing((prev) =>
          wantsContents({
            headings: headingCount,
            height,
            viewport: window.innerHeight,
            showing: prev,
          }),
        );
      });
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(column);
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [articleRef, headingCount, enabled]);
  return enabled && showing;
}

/** Notion's floating outline: quiet ticks at the right edge that open into the full list. */
export function TocRail({
  headings,
  articleRef,
  onHide,
}: {
  headings: DocHeading[];
  articleRef: RefObject<HTMLElement | null>;
  /** Set when it showed by itself: offers turning it off for this page. */
  onHide?: () => void;
}) {
  const active = useActiveHeading(headings);
  const [room, setRoom] = useState(false);

  useEffect(() => {
    const article = articleRef.current;
    const column = article?.querySelector<HTMLElement>(".easel-page-main");
    if (!article || !column) return;
    const check = () => {
      const contentRight =
        column.getBoundingClientRect().right -
        Number.parseFloat(getComputedStyle(column).paddingRight);
      setRoom(article.getBoundingClientRect().right - contentRight >= 112);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(article);
    observer.observe(column);
    return () => observer.disconnect();
  }, [articleRef]);

  if (headings.length < 2 || !room) return null;
  const min = Math.min(...headings.map((h) => h.level));

  return (
    <nav className="easel-toc-rail" aria-label="Table of contents">
      <div className="easel-toc-rail-sticky">
        <div className="relative">
          <div className="easel-toc-ticks" aria-hidden>
            {headings.slice(0, 24).map((h) => (
              <span
                key={h.id}
                className="easel-toc-tick"
                data-active={h.id === active}
                style={{ width: 16 - Math.min(2, h.level - min) * 4 }}
              />
            ))}
          </div>
          <div className="easel-toc-card easel-scroll">
            {headings.map((h) => (
              <a
                key={h.id}
                href={`#${h.id}`}
                data-active={h.id === active}
                className="easel-toc-link"
                style={{ paddingLeft: 8 + indent(h.level, min) }}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToHeading(h.id);
                }}
              >
                {h.text}
              </a>
            ))}
            {onHide ? (
              <button type="button" className="easel-toc-link easel-toc-hide" onClick={onHide}>
                Hide on this page
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </nav>
  );
}

export function TocInline({ headings, editable }: { headings: DocHeading[]; editable: boolean }) {
  if (!headings.length)
    return editable ? (
      <div className="mb-4 flex items-center gap-2 px-0.5 text-[14px] text-[var(--text-tertiary)]">
        <ListTree size={16} className="shrink-0" aria-hidden />
        Add headings to fill the table of contents
      </div>
    ) : null;
  const min = Math.min(...headings.map((h) => h.level));
  return (
    <nav aria-label="Table of contents" className="mb-5 border-l-2 border-[var(--border)] pl-3">
      {headings.map((h) => (
        <a
          key={h.id}
          href={`#${h.id}`}
          className="easel-hover block truncate rounded-[6px] px-1.5 py-[3px] text-[14px] leading-[21px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
          style={{ marginLeft: indent(h.level, min) }}
          onClick={(e) => {
            e.preventDefault();
            scrollToHeading(h.id);
          }}
        >
          {h.text}
        </a>
      ))}
    </nav>
  );
}
