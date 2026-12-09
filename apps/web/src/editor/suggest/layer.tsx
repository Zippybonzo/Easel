"use client";

import { cn } from "@/lib/cn";
import { scrollBehavior, usePresence } from "@/lib/motion";
import { relativeTime } from "@/lib/time";
import { yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { type BlockLike, diffBlocks, inlineDiffable, inlineText } from "@/suggestions/block-diff";
import { authorsLabel, resolveSuggestionOn, useSuggestionsOf } from "@/suggestions/client";
import type { BlockDraft, SuggestionDTO } from "@/suggestions/types";
import { type DiffOp, wordDiff } from "@/suggestions/word-diff";
import { Avatar } from "@/ui/avatar";
import { Check, ChevronDown, ChevronUp, PenLine, RotateCcw, X } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { undoBoundary } from "../insert-lines";
import { liveView } from "../live-view";
import { applyDraft, describe, isStale } from "./apply";
import { type SuggestMark, type SuggestView, type SuggestWidget, setSuggestViews } from "./plugin";
import type { SuggestSession } from "./session";

/**
 * Suggested edits on a page, where they'd land (docs/suggestions.md).
 *
 * Reading or editing: everyone's open suggestions. A rewrite of a block's words shows in the
 * block itself, the words it takes out struck through and the words it brings in drawn in green,
 * with a bar under it to accept or reject; a whole-block change shows the proposed blocks in a
 * card. Suggesting: your own copy, your changes washed green as you type, what you removed left
 * as a ghost you can bring back, and everyone else's suggestions as they are.
 */

type Props = {
  editor: any;
  pageId: string;
  userId: string;
  session: SuggestSession | null;
  canResolve: boolean;
  locked: boolean;
  /** Draws blocks read-only, for a card's proposed content. */
  renderBlocks: (blocks: any[]) => ReactNode;
  /** Leaves suggesting mode. */
  onStopSuggesting: () => void;
};

type Card =
  | {
      kind: "theirs";
      /** Its proposed blocks are drawn in the page (an addition, a whole-block rewrite). */
      preview: boolean;
      key: string;
      s: SuggestionDTO;
      stale: boolean;
      inline: boolean;
      /** For a rewrite of words: what it does, in a line ("Replace “Friday” with “Thursday”"). */
      summary?: string;
      order: number;
    }
  | { kind: "ghost"; key: string; draft: BlockDraft; order: number };

const opsToDisplay = (
  ops: DiffOp[],
  side: "before" | "after",
): { marks: SuggestMark[]; widgets: SuggestWidget[] } => {
  // `before`: the page shows the old text; removed words are marked in it and added words are
  // drawn in. `after`: it shows the new text (your copy); the other way round.
  const marks: SuggestMark[] = [];
  const widgets: SuggestWidget[] = [];
  let at = 0;
  for (const op of ops) {
    const shown = op.type === "eq" || (side === "before" ? op.type === "del" : op.type === "ins");
    if (shown) {
      if (op.type !== "eq")
        marks.push({
          from: at,
          to: at + op.text.length,
          className: op.type === "del" ? "suggest-del" : "suggest-ins",
        });
      at += op.text.length;
    } else
      widgets.push({
        at,
        text: op.text,
        className:
          op.type === "ins" ? "suggest-ins suggest-ins--drawn" : "suggest-del suggest-del--drawn",
      });
  }
  return { marks, widgets };
};

const quote = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return `“${t.length > 60 ? `${t.slice(0, 57)}…` : t}”`;
};

/** A rewrite of words, said the way a person would: add this, remove that, replace this. */
function summarize(ops: DiffOp[]): string {
  const added = ops
    .filter((o) => o.type === "ins")
    .map((o) => o.text)
    .join(" ");
  const removed = ops
    .filter((o) => o.type === "del")
    .map((o) => o.text)
    .join(" ");
  const changes = ops.filter((o) => o.type !== "eq").length;
  if (added.trim() && !removed.trim()) return `Add ${quote(added)}`;
  if (removed.trim() && !added.trim()) return `Remove ${quote(removed)}`;
  if (changes === 2) return `Replace ${quote(removed)} with ${quote(added)}`;
  return "Reword this";
}

function allIds(blocks: BlockLike[], out: string[] = []): string[] {
  for (const b of blocks) {
    out.push(b.id);
    if (b.children?.length) allIds(b.children, out);
  }
  return out;
}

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

/** Where a removed block's ghost goes in your copy: beside a neighbour that is still there. */
function ghostAnchor(
  live: BlockLike[],
  id: string,
  has: (id: string) => boolean,
): { blockId: string | null; before: boolean } {
  const find = (
    list: BlockLike[],
    parent: BlockLike | null,
  ): { list: BlockLike[]; i: number; parent: BlockLike | null } | null => {
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.id === id) return { list, i, parent };
      const inner = find(list[i]!.children ?? [], list[i]!);
      if (inner) return inner;
    }
    return null;
  };
  const at = find(live, null);
  if (!at) return { blockId: null, before: false };
  for (let i = at.i - 1; i >= 0; i--)
    if (has(at.list[i]!.id)) return { blockId: at.list[i]!.id, before: false };
  for (let i = at.i + 1; i < at.list.length; i++)
    if (has(at.list[i]!.id)) return { blockId: at.list[i]!.id, before: true };
  if (at.parent && has(at.parent.id)) return { blockId: at.parent.id, before: false };
  return { blockId: null, before: false };
}

export function SuggestLayer({
  editor,
  pageId,
  userId,
  session,
  canResolve,
  locked,
  renderBlocks,
  onStopSuggesting,
}: Props) {
  const { toast } = useToast();
  const { payload } = useSuggestionsOf(pageId);
  const [version, setVersion] = useState(0);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const hosts = useRef(new Map<string, HTMLElement>());
  const suggesting = !!session;

  const all = useMemo(
    () => (payload?.suggestions ?? []).filter((s) => s.target === "block"),
    [payload],
  );
  // Your own open ones are in your copy while you suggest; everyone's otherwise.
  const theirs = useMemo(
    () => (suggesting ? all.filter((s) => s.author.id !== userId) : all),
    [all, suggesting, userId],
  );

  // Positions, staleness and your own changes follow the page as it changes.
  useEffect(() => {
    let frame = 0;
    const bump = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setVersion((v) => v + 1));
    };
    const off = editor.onChange?.(bump);
    // The document can arrive (the first sync) before this subscribes: look again now.
    bump();
    return () => {
      cancelAnimationFrame(frame);
      off?.();
    };
  }, [editor]);

  // A fresh suggesting copy gets your open suggestions put back before anything is drawn.
  useEffect(() => {
    if (!session?.seed) return;
    for (const draft of session.seed) {
      try {
        applyDraft(editor, draft);
      } catch {}
    }
    session.seeded();
  }, [editor, session]);

  const mine = useMemo(() => {
    void version;
    if (!session) return null;
    const live = yDocToBlocks(session.live) as unknown as BlockLike[];
    const copy = yDocToBlocks(session.doc) as unknown as BlockLike[];
    return { live, drafts: diffBlocks(live, copy) };
  }, [session, version]);

  const hostFor = useCallback((key: string) => {
    let host = hosts.current.get(key);
    if (!host) {
      host = document.createElement("div");
      host.className = "suggest-host";
      host.contentEditable = "false";
      host.setAttribute("data-inline-composer", "");
      host.setAttribute("data-suggest-key", key);
      hosts.current.set(key, host);
    }
    return host;
  }, []);

  const { views, cards } = useMemo(() => {
    void version;
    const views: SuggestView[] = [];
    const cards: Card[] = [];
    const order = blockOrder(editor);
    const inlineOn = new Set<string>();

    // Newest first, so the latest rewrite of a block is the one drawn in its words.
    for (const s of [...theirs].reverse()) {
      const key = `s:${s.id}`;
      const stale = isStale(editor, s);
      const after = Array.isArray(s.after) ? (s.after as BlockLike[]) : [];
      const attrs = { "data-suggest-key": key };
      if (s.op === "insert") {
        const anchor = s.anchorId && editor.getBlock(s.anchorId) ? s.anchorId : null;
        views.push({
          key,
          blockId: anchor,
          host: hostFor(key),
          hostBefore: s.placement === "before",
          hostOrder: 1,
          attrs,
        });
        cards.push({
          kind: "theirs",
          preview: true,
          key,
          s,
          stale: false,
          inline: false,
          order: anchor ? (order.get(anchor) ?? 0) + 0.5 : -1,
        });
        continue;
      }
      const target = s.targetId && editor.getBlock(s.targetId) ? s.targetId : null;
      const current = target ? editor.getBlock(target) : null;
      let inline = false;
      let summary: string | undefined;
      const view: SuggestView = { key, blockId: target, attrs };
      if (s.op === "delete") view.blockClass = "suggest-target suggest-removing";
      else if (
        current &&
        !stale &&
        after[0] &&
        !inlineOn.has(target!) &&
        inlineDiffable(current as BlockLike, after[0])
      ) {
        const ops = wordDiff(inlineText(current.content) ?? "", inlineText(after[0].content) ?? "");
        if (ops) {
          Object.assign(view, opsToDisplay(ops, "before"));
          view.blockClass = "suggest-target";
          summary = summarize(ops);
          inline = true;
          inlineOn.add(target!);
        }
      }
      // A rewrite that isn't only words: the block struck out, what would replace it drawn under.
      const preview = !inline && s.op === "replace" && !stale && after.length > 0;
      if (preview) {
        view.blockClass = "suggest-target suggest-replacing";
        view.host = hostFor(key);
      }
      if (key === currentKey) view.blockClass = cn(view.blockClass, "suggest-current");
      views.push(view);
      cards.push({
        kind: "theirs",
        preview,
        key,
        s,
        stale,
        inline,
        summary,
        order: target ? (order.get(target) ?? 0) : Number.MAX_SAFE_INTEGER,
      });
    }

    // Your own changes while suggesting, drawn as you make them.
    if (mine) {
      for (const draft of mine.drafts) {
        if (draft.op === "replace") {
          const before = draft.before as BlockLike;
          const after = (draft.after as BlockLike[])[0]!;
          const view: SuggestView = {
            key: `m:${draft.key}`,
            blockId: draft.targetId,
            blockClass: "suggest-mine",
          };
          if (inlineDiffable(before, after)) {
            const ops = wordDiff(inlineText(before.content) ?? "", inlineText(after.content) ?? "");
            if (ops) Object.assign(view, opsToDisplay(ops, "after"));
            else view.blockClass = "suggest-mine suggest-mine--whole";
          } else view.blockClass = "suggest-mine suggest-mine--whole";
          views.push(view);
        } else if (draft.op === "insert") {
          for (const id of allIds(draft.after as BlockLike[]))
            views.push({
              key: `m:${draft.key}:${id}`,
              blockId: id,
              blockClass: "suggest-mine suggest-mine--added",
            });
        } else {
          const key = `g:${draft.key}`;
          const anchor = ghostAnchor(mine.live, draft.targetId!, (id) => !!editor.getBlock(id));
          views.push({
            key,
            blockId: anchor.blockId,
            host: hostFor(key),
            hostBefore: anchor.before,
          });
          cards.push({
            kind: "ghost",
            key,
            draft,
            order: anchor.blockId ? (order.get(anchor.blockId) ?? 0) + 0.5 : -1,
          });
        }
      }
    }
    cards.sort((a, b) => a.order - b.order);
    return { views, cards };
  }, [editor, theirs, mine, hostFor, currentKey, version]);

  useEffect(() => {
    const view = liveView(editor);
    if (view) setSuggestViews(view, views);
  }, [editor, views]);

  useEffect(
    () => () => {
      const view = liveView(editor);
      if (view) setSuggestViews(view, []);
    },
    [editor],
  );

  useEffect(() => {
    const keys = new Set(cards.map((c) => c.key));
    for (const key of [...hosts.current.keys()]) if (!keys.has(key)) hosts.current.delete(key);
  }, [cards]);

  const reviewable = cards.filter(
    (c): c is Extract<Card, { kind: "theirs" }> => c.kind === "theirs",
  );
  const index = Math.max(
    0,
    reviewable.findIndex((c) => c.key === currentKey),
  );

  // The card that shows on hover: who suggested it, and Accept / Reject. It stays while the
  // pointer is on the suggestion or the card, and for a moment after, so it can be reached.
  const [hover, setHover] = useState<{ key: string; rect: DOMRect } | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openAfterScroll = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keepOpen = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);
  const closeSoon = useCallback(() => {
    keepOpen();
    closeTimer.current = setTimeout(() => setHover(null), 220);
  }, [keepOpen]);
  const targetOf = useCallback(
    (key: string): Element | null => {
      const root = liveView(editor)?.dom;
      if (!root) return null;
      const all = [...root.querySelectorAll(`[data-suggest-key="${CSS.escape(key)}"]`)];
      // The words themselves rather than the whole block, when there are some.
      return all.find((el) => el.tagName === "SPAN") ?? all[0] ?? null;
    },
    [editor],
  );
  const showFor = useCallback(
    (key: string) => {
      const el = targetOf(key);
      keepOpen();
      // A suggestion whose block has gone has nothing to hover: it opens above the review bar.
      const rect =
        el?.getBoundingClientRect() ??
        new DOMRect(window.innerWidth / 2 - CARD_WIDTH / 2, window.innerHeight - 64, CARD_WIDTH, 0);
      setHover({ key, rect });
    },
    [targetOf, keepOpen],
  );

  useEffect(() => {
    const root = liveView(editor)?.dom;
    if (!root) return;
    const keyAt = (target: EventTarget | null) =>
      (target as Element | null)
        ?.closest?.("[data-suggest-key]")
        ?.getAttribute("data-suggest-key") ?? null;
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const key = keyAt(event.target);
      if (key?.startsWith("s:")) showFor(key);
    };
    const onOut = (event: PointerEvent) => {
      if (keyAt(event.target) && !keyAt(event.relatedTarget)) closeSoon();
    };
    // A tap (or a click) opens it too, for touch screens and for keeping it put.
    const onClick = (event: MouseEvent) => {
      const key = keyAt(event.target);
      if (key?.startsWith("s:")) {
        setCurrentKey(key);
        showFor(key);
      }
    };
    root.addEventListener("pointerover", onOver);
    root.addEventListener("pointerout", onOut);
    root.addEventListener("click", onClick);
    return () => {
      root.removeEventListener("pointerover", onOver);
      root.removeEventListener("pointerout", onOut);
      root.removeEventListener("click", onClick);
    };
  }, [editor, showFor, closeSoon, version]);

  // Scrolling moves the page under the card: it goes, and comes back on the next hover.
  useEffect(() => {
    if (!hover) return;
    const close = () => setHover(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [hover]);

  const scrollTo = useCallback(
    (card: Card | undefined) => {
      if (!card) return;
      setCurrentKey(card.key);
      setHover(null);
      const el = targetOf(card.key);
      el?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      // Opens once the scroll has settled, where the suggestion now is.
      if (openAfterScroll.current) clearTimeout(openAfterScroll.current);
      openAfterScroll.current = setTimeout(() => {
        openAfterScroll.current = null;
        showFor(card.key);
      }, 380);
    },
    [targetOf, showFor],
  );

  // A pending open belongs to the document it was scheduled in.
  useEffect(
    () => () => {
      if (openAfterScroll.current) clearTimeout(openAfterScroll.current);
      openAfterScroll.current = null;
    },
    [editor],
  );

  const accept = useCallback(
    async (card: Extract<Card, { kind: "theirs" }>, options: { quiet?: boolean } = {}) => {
      if (!canResolve || locked || suggesting) return false;
      if (isStale(editor, card.s)) {
        if (!options.quiet)
          toast("This part of the page has changed since, so it can’t be applied");
        return false;
      }
      const res = await resolveSuggestionOn(pageId, card.s.id, "accept");
      if (!res.ok) {
        if (!options.quiet) toast(res.message, { tone: "error" });
        return false;
      }
      try {
        if (!options.quiet) undoBoundary(editor);
        applyDraft(editor, card.s as unknown as BlockDraft);
        if (!options.quiet) undoBoundary(editor);
      } catch {
        toast("Accepted, but the page had moved on: please make that change by hand", {
          tone: "error",
        });
      }
      return true;
    },
    [canResolve, editor, locked, pageId, suggesting, toast],
  );

  const reject = useCallback(
    async (card: Extract<Card, { kind: "theirs" }>) => {
      const res = await resolveSuggestionOn(pageId, card.s.id, "reject");
      if (!res.ok) toast(res.message, { tone: "error" });
    },
    [pageId, toast],
  );

  const resolveAll = useCallback(
    async (accepting: boolean) => {
      const list = [...reviewable].reverse();
      if (accepting) undoBoundary(editor);
      let skipped = 0;
      for (const card of list) {
        if (accepting) {
          if (!(await accept(card, { quiet: true }))) skipped++;
        } else await reject(card);
      }
      if (accepting) undoBoundary(editor);
      if (skipped)
        toast(
          skipped === 1
            ? "1 suggestion is out of date and was left for you to look at"
            : `${skipped} suggestions are out of date and were left for you to look at`,
        );
    },
    [reviewable, accept, reject, editor, toast],
  );

  const restore = useCallback(
    (draft: BlockDraft) => {
      const live = mine?.live ?? [];
      const anchor = ghostAnchor(live, draft.targetId!, (id) => !!editor.getBlock(id));
      const block = draft.before as BlockLike;
      try {
        if (anchor.blockId)
          editor.insertBlocks([block], anchor.blockId, anchor.before ? "before" : "after");
        else if (editor.document[0]) editor.insertBlocks([block], editor.document[0].id, "before");
      } catch {}
    },
    [editor, mine],
  );

  const changes = mine?.drafts.length ?? 0;
  const bar = usePresence(suggesting || reviewable.length > 0, 120);

  const hovered = hover ? reviewable.find((c) => c.key === hover.key) : undefined;

  return (
    <>
      {cards.map((card) =>
        card.kind === "ghost"
          ? createPortal(
              <Ghost key={card.key} draft={card.draft} onRestore={() => restore(card.draft)} />,
              hostFor(card.key),
              card.key,
            )
          : card.preview
            ? createPortal(
                <Preview
                  key={card.key}
                  card={card}
                  current={card.key === currentKey}
                  renderBlocks={renderBlocks}
                />,
                hostFor(card.key),
                card.key,
              )
            : null,
      )}
      {hover && hovered
        ? createPortal(
            <HoverCard
              card={hovered}
              rect={hover.rect}
              mineId={userId}
              canResolve={canResolve && !locked && !suggesting}
              suggesting={suggesting}
              onEnter={keepOpen}
              onLeave={closeSoon}
              onAccept={() => {
                setHover(null);
                void accept(hovered);
              }}
              onReject={() => {
                setHover(null);
                void reject(hovered);
              }}
            />,
            document.body,
          )
        : null}
      {bar.mounted
        ? createPortal(
            suggesting ? (
              <div
                className="suggest-review-bar suggest-review-bar--suggesting ai-rise"
                role="status"
                data-state={bar.state}
              >
                <span className="suggest-review-dot" aria-hidden />
                <span className="suggest-review-title">Suggesting</span>
                <span className="suggest-review-meta" aria-live="polite">
                  {changes === 0
                    ? "Type anywhere to suggest a change"
                    : `${changes} ${changes === 1 ? "change" : "changes"} · ${session?.saving ? "Saving…" : "Saved"}`}
                </span>
                <span className="ai-review-divider" aria-hidden />
                <button type="button" className="ai-review-button" onClick={onStopSuggesting}>
                  Done
                </button>
              </div>
            ) : (
              <div
                className="suggest-review-bar ai-rise"
                role="toolbar"
                aria-label="Suggested edits"
                data-state={bar.state}
                inert={bar.state === "closed"}
              >
                <PenLine size={15} className="text-[var(--suggest-text)]" />
                <span className="ai-review-count" aria-live="polite">
                  {Math.min(index + 1, reviewable.length)} of {reviewable.length}
                  <span className="ai-review-source">
                    {" · from "}
                    {authorsLabel(reviewable.map((c) => c.s))}
                  </span>
                </span>
                <Tooltip label="Previous">
                  <button
                    type="button"
                    className="ai-review-icon"
                    aria-label="Previous suggestion"
                    onClick={() =>
                      scrollTo(reviewable[(index - 1 + reviewable.length) % reviewable.length])
                    }
                  >
                    <ChevronUp size={16} />
                  </button>
                </Tooltip>
                <Tooltip label="Next">
                  <button
                    type="button"
                    className="ai-review-icon"
                    aria-label="Next suggestion"
                    onClick={() => scrollTo(reviewable[(index + 1) % reviewable.length])}
                  >
                    <ChevronDown size={16} />
                  </button>
                </Tooltip>
                {canResolve && !locked ? (
                  <>
                    <span className="ai-review-divider" aria-hidden />
                    <button
                      type="button"
                      className="ai-review-button suggest-review-button--primary"
                      onClick={() => void resolveAll(true)}
                    >
                      Accept all
                    </button>
                    <button
                      type="button"
                      className="ai-review-button"
                      onClick={() => void resolveAll(false)}
                    >
                      Reject all
                    </button>
                  </>
                ) : locked && canResolve ? (
                  <span className="ai-review-note">This page is locked</span>
                ) : null}
              </div>
            ),
            document.body,
          )
        : null}
    </>
  );
}

/** What an addition or a whole-block rewrite would put on the page, washed green in place. */
function Preview({
  card,
  current,
  renderBlocks,
}: {
  card: Extract<Card, { kind: "theirs" }>;
  current: boolean;
  renderBlocks: (blocks: any[]) => ReactNode;
}) {
  const after = Array.isArray(card.s.after) ? (card.s.after as any[]) : [];
  return (
    <div
      className={cn("suggest-preview ai-rise", current && "suggest-preview--current")}
      data-op={card.s.op}
      data-suggest-key={card.key}
    >
      {renderBlocks(after)}
    </div>
  );
}

const CARD_WIDTH = 300;

/** Who suggested it, when, and Accept / Reject: a comment that appears over the suggestion. */
function HoverCard({
  card,
  rect,
  mineId,
  canResolve,
  suggesting,
  onEnter,
  onLeave,
  onAccept,
  onReject,
}: {
  card: Extract<Card, { kind: "theirs" }>;
  rect: DOMRect;
  mineId: string;
  canResolve: boolean;
  suggesting: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const { s, stale } = card;
  const own = s.author.id === mineId;
  const below = rect.bottom + 140 < window.innerHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 8));
  const top = below ? rect.bottom + 6 : rect.top - 6;
  return (
    <div
      className="suggest-hover-card"
      role="dialog"
      aria-label={`Suggestion from ${own ? "you" : s.author.name}`}
      data-side={below ? "bottom" : "top"}
      style={{ left, top, width: CARD_WIDTH }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      <div className="flex items-center gap-2">
        <Avatar name={s.author.name} src={s.author.avatarUrl} userId={s.author.id} size={22} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="suggest-card-who truncate">{own ? "You" : s.author.name}</div>
          <div
            className="truncate text-[12px] text-[var(--text-tertiary)]"
            suppressHydrationWarning
          >
            {relativeTime(s.updatedAt)}
          </div>
        </div>
      </div>
      <p className="mt-1.5 text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {stale
          ? "Suggested a change to an earlier version of this part of the page."
          : (card.summary ?? describe(s).replace(/^suggested/, "Suggested"))}
      </p>
      {(canResolve || own) && !(suggesting && !own) ? (
        <div className="mt-2 flex items-center justify-end gap-1">
          {canResolve && !stale ? (
            <button
              type="button"
              className="suggest-button suggest-button--accept"
              onClick={onAccept}
              aria-label={`Accept ${s.author.name}’s suggestion`}
            >
              <Check size={14} />
              Accept
            </button>
          ) : null}
          <button
            type="button"
            className="suggest-button"
            onClick={onReject}
            aria-label={own ? "Withdraw your suggestion" : `Reject ${s.author.name}’s suggestion`}
          >
            <X size={14} />
            {own ? "Withdraw" : stale ? "Dismiss" : "Reject"}
          </button>
        </div>
      ) : suggesting && !own ? (
        <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)]">
          Switch to Editing to accept or reject it.
        </p>
      ) : null}
    </div>
  );
}

function Ghost({ draft, onRestore }: { draft: BlockDraft; onRestore: () => void }) {
  const block = draft.before as BlockLike;
  const text = inlineText(block.content)?.trim();
  return (
    <div className="suggest-ghost ai-rise">
      <span className="suggest-ghost-text">
        {text || `Removed ${block.type.replace(/([A-Z])/g, " $1").toLowerCase()}`}
      </span>
      <Tooltip label="Keep it">
        <button
          type="button"
          className="suggest-button"
          onClick={onRestore}
          aria-label="Keep this block"
        >
          <RotateCcw size={13} />
          <span className="suggest-button-label">Keep</span>
        </button>
      </Tooltip>
    </div>
  );
}
