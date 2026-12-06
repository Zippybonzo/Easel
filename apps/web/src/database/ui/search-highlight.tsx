"use client";

import { type RefObject, useEffect } from "react";
import { searchRanges } from "../view-tabs";

const NAME = "easel-database-search";
const MAX_RANGES = 2000;
const SKIP = "input, textarea, [contenteditable='true'], [data-search-ignore]";

const owners = new Map<symbol, Range[]>();

type HighlightRegistry = { set(name: string, value: unknown): void; delete(name: string): void };

const registry = (): HighlightRegistry | null =>
  typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined"
    ? ((CSS as unknown as { highlights: HighlightRegistry }).highlights ?? null)
    : null;

function publish() {
  const highlights = registry();
  if (!highlights) return;
  const ranges = [...owners.values()].flat();
  if (ranges.length) highlights.set(NAME, new Highlight(...ranges));
  else highlights.delete(NAME);
}

function collect(root: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement && !node.parentElement.closest(SKIP)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_RANGES; node = walker.nextNode()) {
    for (const [start, end] of searchRanges((node as Text).data, query)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      ranges.push(range);
    }
  }
  return ranges;
}

/**
 * Marks every visible occurrence of the search inside `ref` with the CSS Custom Highlight
 * API, so cells in any layout light up without each one knowing about search, and the DOM
 * is never rewritten under the editors.
 */
export function useSearchHighlight(ref: RefObject<HTMLElement | null>, query: string) {
  useEffect(() => {
    const root = ref.current;
    const needle = query.trim();
    if (!root || !needle || !registry()) return;
    const key = Symbol("search");
    let frame = 0;
    const run = () => {
      frame = 0;
      owners.set(key, collect(root, needle));
      publish();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    const observer = new MutationObserver(schedule);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      owners.delete(key);
      publish();
    };
  }, [ref, query]);
}

export function SearchHighlightStyle() {
  return (
    <style href="easel-database-search" precedence="medium">
      {`::highlight(${NAME}) { background-color: var(--search-highlight); color: inherit; }`}
    </style>
  );
}
