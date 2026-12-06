"use client";

import {
  type SuggestionSet,
  addSuggestions,
  resolveSuggestion,
  useSuggestions,
} from "@/ai/suggestions";
import type { AiSuggestedEdit } from "@/ai/types";
import { cn } from "@/lib/cn";
import { scrollBehavior, usePresence } from "@/lib/motion";
import { inlineToPlain } from "@/lib/rich-text";
import { AiMark, AiMarkdown } from "@/ui/ai";
import { Check, ChevronDown, ChevronUp, X } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { undoBoundary } from "../insert-lines";
import { liveView } from "../live-view";
import { applySuggestedEdit } from "./apply";
import { setAiSuggestions } from "./plugin";

/**
 * Edits Easel Agent proposed for this page, shown where they would land, top to bottom: what
 * would go struck through, what would arrive in the AI wash, each with Accept and Reject, and a
 * bar to walk through them. A layer of decorations: nothing reaches the document until it is
 * accepted, and then it goes in through the editor (synced, undoable, refused on a locked page).
 */

type Item = {
  key: string;
  setId: string;
  source: string;
  edit: AiSuggestedEdit;
  /** The block no longer says what the suggestion was made against. */
  stale: boolean;
  order: number;
};

const norm = (text: string) => text.replace(/\s+/g, " ").trim();

export const SUGGESTION_KEYS = {
  previous: "Alt+↑",
  next: "Alt+↓",
  accept: "Alt+Enter",
  reject: "Alt+Shift+Enter",
  acceptAll: "Mod+Alt+Enter",
  rejectAll: "Mod+Alt+Shift+Enter",
} as const;

function staleness(editor: any, edit: AiSuggestedEdit): boolean {
  if (!edit.blockId) return false;
  const block = editor.getBlock(edit.blockId);
  if (!block) return true;
  if (edit.kind === "insert_after") return false;
  if (!edit.before.trim()) return false;
  const current = Array.isArray(block.content) ? inlineToPlain(block.content) : "";
  return norm(current) !== norm(edit.before);
}

/** Document order of blocks, by id, for sorting suggestions top to bottom. */
function blockOrder(editor: any): Map<string, number> {
  const order = new Map<string, number>();
  let n = 0;
  const walk = (blocks: any[]) => {
    for (const block of blocks ?? []) {
      order.set(block.id, n++);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(editor.document ?? []);
  return order;
}

export function SuggestionsLayer({
  editor,
  pageId,
  readOnly,
}: {
  editor: any;
  pageId: string;
  readOnly: boolean;
}) {
  const sets = useSuggestions(pageId);
  const [version, setVersion] = useState(0);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const hosts = useRef(new Map<string, HTMLElement>());

  useDevSuggestions(editor, pageId);

  // Re-check positions and staleness as the page changes under the suggestions.
  useEffect(() => {
    if (!sets.length) return;
    return editor.onChange?.(() => setVersion((v) => v + 1));
  }, [editor, sets.length]);

  const items = useMemo<Item[]>(() => {
    void version;
    if (!sets.length) return [];
    const order = blockOrder(editor);
    const list: Item[] = [];
    for (const set of sets)
      for (const edit of set.edits)
        list.push({
          key: `${set.id}:${edit.id}`,
          setId: set.id,
          source: set.source,
          edit,
          stale: staleness(editor, edit),
          order: edit.blockId ? (order.get(edit.blockId) ?? Number.MAX_SAFE_INTEGER) : -1,
        });
    return list.sort((a, b) => a.order - b.order);
  }, [sets, editor, version]);

  const hostFor = useCallback((key: string) => {
    let host = hosts.current.get(key);
    if (!host) {
      host = document.createElement("div");
      host.className = "ai-host ai-suggest-host";
      host.contentEditable = "false";
      host.setAttribute("data-inline-composer", "");
      hosts.current.set(key, host);
    }
    return host;
  }, []);

  const index = Math.max(
    0,
    items.findIndex((item) => item.key === currentKey),
  );
  const current = items[index] ?? null;

  // Forget hosts for suggestions that are gone.
  useEffect(() => {
    const keys = new Set(items.map((i) => i.key));
    for (const key of [...hosts.current.keys()]) if (!keys.has(key)) hosts.current.delete(key);
  }, [items]);

  useEffect(() => {
    const view = liveView(editor);
    if (!view) return;
    setAiSuggestions(
      view,
      items
        .filter((item) => item.edit.blockId === null || editor.getBlock(item.edit.blockId))
        .map((item) => ({
          key: item.key,
          blockId: item.edit.blockId,
          strike: !item.stale && item.edit.kind !== "insert_after",
          current: item.key === current?.key,
          host: hostFor(item.key),
        })),
    );
  }, [editor, items, current?.key, hostFor]);

  useEffect(
    () => () => {
      const view = liveView(editor);
      if (view) setAiSuggestions(view, []);
    },
    [editor],
  );

  const scrollTo = useCallback(
    (item: Item | undefined) => {
      if (!item) return;
      setCurrentKey(item.key);
      requestAnimationFrame(() => {
        const host = hosts.current.get(item.key);
        const block = item.edit.blockId
          ? liveView(editor)?.dom.querySelector(
              `[data-node-type="blockContainer"][data-id="${CSS.escape(item.edit.blockId)}"]`,
            )
          : null;
        (block ?? host)?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      });
    },
    [editor],
  );

  const resolve = useCallback(
    (item: Item, accept: boolean, options: { boundary?: boolean } = {}) => {
      if (accept) {
        if (readOnly || item.stale) return false;
        const ok = applySuggestedEdit(editor, item.edit, options);
        if (!ok) return false;
      }
      resolveSuggestion(pageId, item.setId, item.edit.id);
      return true;
    },
    [editor, pageId, readOnly],
  );

  const resolveCurrent = useCallback(
    (accept: boolean) => {
      if (!current) return;
      const next = items[index + 1] ?? items[index - 1];
      if (resolve(current, accept) && next) setCurrentKey(next.key);
    },
    [current, items, index, resolve],
  );

  const resolveAll = useCallback(
    (accept: boolean) => {
      if (accept && !readOnly) {
        undoBoundary(editor);
        // Bottom to top, so an insert never moves the block a later edit points at.
        for (const item of [...items].reverse())
          if (!item.stale) resolve(item, true, { boundary: false });
        undoBoundary(editor);
      }
      for (const item of items)
        if (!accept || item.stale || readOnly) resolveSuggestion(pageId, item.setId, item.edit.id);
    },
    [editor, items, pageId, readOnly, resolve],
  );

  // Keyboard: walk, accept and reject from anywhere on the page.
  useEffect(() => {
    if (!items.length) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      let handled = true;
      if (event.key === "ArrowDown" && !mod && !event.shiftKey)
        scrollTo(items[(index + 1) % items.length]);
      else if (event.key === "ArrowUp" && !mod && !event.shiftKey)
        scrollTo(items[(index - 1 + items.length) % items.length]);
      else if (event.key === "Enter" && mod) resolveAll(!event.shiftKey);
      else if (event.key === "Enter") resolveCurrent(!event.shiftKey);
      else handled = false;
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [items, index, scrollTo, resolveCurrent, resolveAll]);

  // The bar stays a moment after the last suggestion is settled, to sink away rather than vanish.
  const bar = usePresence(items.length > 0, 120);
  const shown = useRef({ position: 0, total: 0, source: "Easel Agent" });
  if (items.length) {
    const sources = [...new Set(items.map((item) => item.source))];
    shown.current = {
      position: index + 1,
      total: items.length,
      source: sources.length === 1 ? (sources[0] ?? "Easel Agent") : "Easel Agent",
    };
  }
  if (!bar.mounted) return null;

  return (
    <>
      {items.map((item) =>
        createPortal(
          <SuggestionCard
            key={item.key}
            item={item}
            current={item.key === current?.key}
            readOnly={readOnly}
            onAccept={() => {
              setCurrentKey(item.key);
              resolve(item, true);
            }}
            onReject={() => resolve(item, false)}
            onFocus={() => setCurrentKey(item.key)}
          />,
          hostFor(item.key),
          item.key,
        ),
      )}
      {createPortal(
        <div
          className="ai-review-bar ai-rise"
          role="toolbar"
          aria-label="Suggested edits"
          data-state={bar.state}
          inert={bar.state === "closed"}
        >
          <AiMark size={16} />
          <span className="ai-review-count" aria-live="polite">
            {shown.current.position} of {shown.current.total}
            <span className="ai-review-source">
              {" · from "}
              {shown.current.source}
            </span>
          </span>
          <Tooltip label="Previous" shortcut={SUGGESTION_KEYS.previous}>
            <button
              type="button"
              className="ai-review-icon"
              aria-label="Previous suggestion"
              onClick={() => scrollTo(items[(index - 1 + items.length) % items.length])}
            >
              <ChevronUp size={16} />
            </button>
          </Tooltip>
          <Tooltip label="Next" shortcut={SUGGESTION_KEYS.next}>
            <button
              type="button"
              className="ai-review-icon"
              aria-label="Next suggestion"
              onClick={() => scrollTo(items[(index + 1) % items.length])}
            >
              <ChevronDown size={16} />
            </button>
          </Tooltip>
          <span className="ai-review-divider" aria-hidden />
          {readOnly ? (
            <span className="ai-review-note">This page is locked</span>
          ) : (
            <Tooltip label="Accept all" shortcut={SUGGESTION_KEYS.acceptAll}>
              <button
                type="button"
                className="ai-review-button ai-review-button--primary"
                onClick={() => resolveAll(true)}
              >
                Accept all
              </button>
            </Tooltip>
          )}
          <Tooltip
            label={readOnly ? "Dismiss all" : "Reject all"}
            shortcut={SUGGESTION_KEYS.rejectAll}
          >
            <button type="button" className="ai-review-button" onClick={() => resolveAll(false)}>
              {readOnly ? "Dismiss all" : "Reject all"}
            </button>
          </Tooltip>
        </div>,
        document.body,
      )}
    </>
  );
}

function SuggestionCard({
  item,
  current,
  readOnly,
  onAccept,
  onReject,
  onFocus,
}: {
  item: Item;
  current: boolean;
  readOnly: boolean;
  onAccept: () => void;
  onReject: () => void;
  onFocus: () => void;
}) {
  const { edit, stale } = item;
  const kindLabel =
    edit.kind === "delete" ? "Remove this block" : edit.kind === "insert_after" ? "Add" : "Rewrite";
  return (
    <div
      className={cn(
        "ai-suggest ai-rise",
        current && "ai-suggest--current",
        stale && "ai-suggest--stale",
      )}
      data-kind={edit.kind}
      onMouseDown={(event) => {
        event.stopPropagation();
        onFocus();
      }}
    >
      {stale ? (
        <p className="ai-suggest-stale">
          This part of the page has changed since the suggestion was made, so it can’t be applied.
        </p>
      ) : edit.kind !== "delete" && edit.after.trim() ? (
        <div className="ai-suggest-after">
          <AiMarkdown text={edit.after} size="page" />
        </div>
      ) : null}
      <div className="ai-suggest-bar">
        <span className="ai-suggest-kind">
          <AiMark size={13} tone="current" />
          {stale ? "Out of date" : kindLabel}
        </span>
        {edit.note ? <span className="ai-suggest-note">{edit.note}</span> : null}
        <span className="flex-1" />
        {!stale && !readOnly ? (
          <Tooltip label="Accept" shortcut={current ? SUGGESTION_KEYS.accept : undefined}>
            <button
              type="button"
              className="ai-suggest-button ai-suggest-button--accept"
              onClick={onAccept}
            >
              <Check size={14} />
              Accept
            </button>
          </Tooltip>
        ) : null}
        <Tooltip
          label={stale || readOnly ? "Dismiss" : "Reject"}
          shortcut={current ? SUGGESTION_KEYS.reject : undefined}
        >
          <button type="button" className="ai-suggest-button" onClick={onReject}>
            <X size={14} />
            {stale || readOnly ? "Dismiss" : "Reject"}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * For trying the review before the agent produces suggestions: on a local install,
 * `easelSuggest()` in the browser console proposes one edit of each kind for the open page.
 */
function useDevSuggestions(editor: any, pageId: string) {
  useEffect(() => {
    const local =
      process.env.NODE_ENV !== "production" ||
      /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
    if (!local) return;
    const w = window as unknown as { easelSuggest?: () => SuggestionSet | null };
    w.easelSuggest = () => {
      const blocks: any[] = [];
      const walk = (list: any[]) => {
        for (const b of list ?? []) {
          blocks.push(b);
          if (b.children?.length) walk(b.children);
        }
      };
      walk(editor.document ?? []);
      const withText = blocks.filter(
        (b) => Array.isArray(b.content) && inlineToPlain(b.content).trim().length > 12,
      );
      const paragraph = withText.find((b) => b.type === "paragraph") ?? withText[0];
      const heading = withText.find((b) => b.type === "heading" && b !== paragraph);
      const doomed = [...withText].reverse().find((b) => b !== paragraph && b !== heading);
      const edits: AiSuggestedEdit[] = [];
      if (paragraph) {
        const before = inlineToPlain(paragraph.content);
        edits.push({
          id: crypto.randomUUID(),
          kind: "replace",
          blockId: paragraph.id,
          before,
          after: `${before
            .replace(/\s+/g, " ")
            .trim()
            .replace(/[.!?]?$/, "")}, said more plainly and with the main point first.`,
          note: "Tighter opening",
        });
      }
      edits.push({
        id: crypto.randomUUID(),
        kind: "insert_after",
        blockId: heading?.id ?? paragraph?.id ?? null,
        before: heading ? inlineToPlain(heading.content) : "",
        after:
          "- [ ] Confirm the scope with the team\n- [ ] Share a first draft by **Friday**\n- [ ] Collect feedback in comments",
        note: "Next steps the page implies",
      });
      if (doomed)
        edits.push({
          id: crypto.randomUUID(),
          kind: "delete",
          blockId: doomed.id,
          before: inlineToPlain(doomed.content),
          after: "",
          note: "Repeats an earlier point",
        });
      const set: SuggestionSet = {
        id: crypto.randomUUID(),
        pageId,
        source: "Easel Agent",
        edits,
        createdAt: Date.now(),
      };
      addSuggestions(set);
      return set;
    };
    return () => {
      w.easelSuggest = undefined;
    };
  }, [editor, pageId]);
}
