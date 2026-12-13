"use client";

import { scrollBehavior } from "@/lib/motion";
import { AiMark, AiPromptBox, type AiPromptBoxHandle } from "@/ui/ai";
import {
  CheckCheck,
  ChevronsDownUp,
  ListChecks,
  Mail,
  MoreHorizontal,
  PenLine,
  ScrollText,
  Users,
  Wand2,
  X,
} from "@/ui/icons";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { liveView } from "../live-view";
import { SHAPE_LABELS, type Shape } from "./actions";
import {
  type AiTarget,
  type CaretTarget,
  type SelectionTarget,
  caretTarget,
  pageText,
  selectionTarget,
  textBefore,
} from "./context";
import { type RunSpec, aiController } from "./controller";
import { DockFrame, useDockPlace } from "./dock-frame";
import { rememberRecent } from "./writing-panel";

/**
 * The page's AI bar, as in Google Docs: a small mark resting at the foot of the page that
 * widens on hover and opens into a prompt. It only starts the writing tools (the same ones as
 * Space, the slash menu and Ask AI): what it asks for is written into the page by the inline
 * writing panel, pending until kept. It reads the page and writes text, nothing more: no
 * searching, no other pages, no tools.
 *
 * Where the writing lands: over the selection when there is one (dismissable from the bar),
 * else at the caret if the person has been in the page, else at the end of the page.
 */

type Spot =
  | { kind: "selection"; target: SelectionTarget; words: number }
  | { kind: "caret"; target: CaretTarget; canContinue: boolean; pageHasText: boolean };

type Chip = {
  key: string;
  label: string;
  icon: ReactNode;
  run?: RunSpec;
  lead?: Shape;
  /** Opens the full inline menu at the same spot. */
  more?: boolean;
};

/** The last block of the page, for writing at the end when the caret hasn't been placed. */
function endTarget(editor: any): CaretTarget | null {
  const blocks = (editor.document as any[]) ?? [];
  const last = blocks[blocks.length - 1];
  if (!last) return null;
  const empty =
    last.type === "paragraph" &&
    Array.isArray(last.content) &&
    !last.content.length &&
    !last.children?.length;
  return { kind: "caret", blockId: last.id, empty };
}

function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** The block a target hangs off, brought into view so the panel opens where the person looks. */
function reveal(target: AiTarget) {
  const id = target.kind === "caret" ? target.blockId : target.blockIds[target.blockIds.length - 1];
  if (!id) return;
  const el = document.querySelector<HTMLElement>(
    `[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`,
  );
  if (!el) return;
  const rect = el.getBoundingClientRect();
  // Room left at the foot for the panel and the bar.
  if (rect.top < 64 || rect.bottom > window.innerHeight - 220)
    el.scrollIntoView({ block: "center", behavior: scrollBehavior() });
}

export function AiDock({ editor, hidden }: { editor: any; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [shape, setShape] = useState<Shape | undefined>();
  const [spot, setSpot] = useState<Spot | null>(null);
  const prompt = useRef<AiPromptBoxHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The person has put the caret in the page, so "here" means something. */
  const touched = useRef(false);

  // Track whether the caret has been placed in the page body at all.
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const view = liveView(editor);
      if (view && event.target instanceof Node && view.dom.contains(event.target))
        touched.current = true;
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [editor]);

  // Sit centred under the page's column, following it as sidebars and panels open and close.
  const place = useDockPlace(
    useCallback(() => liveView(editor)?.dom.closest<HTMLElement>(".easel-editor") ?? null, [editor]),
  );

  const caretSpot = useCallback((): Spot | null => {
    const fromCaret = touched.current ? caretTarget(editor) : null;
    const target = fromCaret && editor.getBlock(fromCaret.blockId) ? fromCaret : endTarget(editor);
    if (!target) return null;
    let canContinue = false;
    let pageHasText = false;
    try {
      canContinue = !!textBefore(editor, target.blockId, 400).trim();
      pageHasText = !!pageText(editor, { max: 200 }).trim();
    } catch {}
    return { kind: "caret", target, canContinue, pageHasText };
  }, [editor]);

  const readSpot = useCallback((): Spot | null => {
    const selection = selectionTarget(editor);
    if (selection)
      return { kind: "selection", target: selection, words: wordCount(selection.text) };
    return caretSpot();
  }, [editor, caretSpot]);

  const expand = () => {
    setSpot(readSpot());
    setOpen(true);
  };

  const collapse = useCallback(
    (refocus: boolean) => {
      setOpen(false);
      setQuery("");
      setShape(undefined);
      setSpot(null);
      if (refocus) editor.focus?.();
    },
    [editor],
  );

  // A writing session opening (from here or anywhere else) folds the bar away.
  useEffect(() => {
    if (hidden && open) collapse(false);
  }, [hidden, open, collapse]);

  // A press elsewhere with nothing typed closes it, as the inline prompt does.
  useEffect(() => {
    if (!open || query.trim()) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      collapse(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, query, collapse]);

  /** Hands the request to the inline writing panel, at the spot read when the bar opened. */
  const start = (run?: RunSpec) => {
    const current = spot ?? readSpot();
    if (!current) return;
    // The page may have changed while the bar was open: a block that's gone falls back.
    let target: AiTarget = current.target;
    if (current.kind === "caret" && !editor.getBlock(current.target.blockId)) {
      const fallback = endTarget(editor);
      if (!fallback) return;
      target = fallback;
    }
    if (current.kind === "selection" && !current.target.blockIds.every((id) => editor.getBlock(id)))
      return collapse(false);
    collapse(false);
    reveal(target);
    aiController(editor).open({ mode: "write", target, run });
  };

  const submit = (value: string) => {
    const instruction = value.trim();
    if (!instruction || !spot) return;
    if (spot.kind === "selection") {
      rememberRecent("selection", instruction);
      start({ action: "custom", instruction });
      return;
    }
    rememberRecent("caret", instruction);
    start({ action: "draft", instruction, shape });
  };

  const pick = (chip: Chip) => {
    if (chip.more) return start();
    if (chip.lead) {
      setShape(chip.lead);
      setQuery(SHAPE_LABELS[chip.lead].lead);
      requestAnimationFrame(() => prompt.current?.focusEnd());
      return;
    }
    if (chip.run) start(chip.run);
  };

  const chips: Chip[] = !spot
    ? []
    : spot.kind === "selection"
      ? [
          {
            key: "improve",
            label: "Improve",
            icon: <Wand2 size={14} />,
            run: { action: "improve" },
          },
          {
            key: "fix",
            label: "Fix spelling",
            icon: <CheckCheck size={14} />,
            run: { action: "fix" },
          },
          {
            key: "shorter",
            label: "Shorter",
            icon: <ChevronsDownUp size={14} />,
            run: { action: "shorter" },
          },
          {
            key: "summarize",
            label: "Summarise",
            icon: <ScrollText size={14} />,
            run: { action: "summarize" },
          },
          { key: "more", label: "More", icon: <MoreHorizontal size={14} />, more: true },
        ]
      : [
          ...(spot.canContinue
            ? [
                {
                  key: "continue",
                  label: "Keep writing",
                  icon: <PenLine size={14} />,
                  run: { action: "continue" } as RunSpec,
                },
              ]
            : []),
          ...(spot.pageHasText
            ? [
                {
                  key: "summarize_page",
                  label: "Summarise",
                  icon: <ScrollText size={14} />,
                  run: { action: "summarize_page" } as RunSpec,
                },
                {
                  key: "action_items_page",
                  label: "Action items",
                  icon: <ListChecks size={14} />,
                  run: { action: "action_items_page" } as RunSpec,
                },
              ]
            : []),
          {
            key: "meeting_notes",
            label: "Meeting notes",
            icon: <Users size={14} />,
            lead: "meeting_notes",
          },
          { key: "email", label: "Email", icon: <Mail size={14} />, lead: "email" },
          { key: "more", label: "More", icon: <MoreHorizontal size={14} />, more: true },
        ];

  if (!place || typeof document === "undefined") return null;

  const placeholder =
    spot?.kind === "selection"
      ? "Tell AI how to change the selected text…"
      : spot?.kind === "caret" && spot.pageHasText
        ? "Ask AI to write something from this page…"
        : "Ask AI to write anything…";

  return (
    <DockFrame
      place={place}
      open={open}
      hidden={hidden}
      rootRef={root}
      idle="Ask AI…"
      onExpand={expand}
    >
          {chips.length ? (
            <div className="ai-dock-chips">
              {chips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className="ai-dock-chip"
                  data-active={chip.lead && chip.lead === shape ? true : undefined}
                  onClick={() => pick(chip)}
                >
                  {chip.icon}
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
          <AiPromptBox
            ref={prompt}
            className="ai-dock-prompt"
            value={query}
            onChange={(value) => {
              setQuery(value);
              if (shape && !value.startsWith(SHAPE_LABELS[shape].lead.trim())) setShape(undefined);
            }}
            onSubmit={submit}
            onEscape={() => {
              if (shape) {
                setShape(undefined);
                setQuery("");
                return;
              }
              collapse(true);
            }}
            autoFocus
            maxRows={6}
            placeholder={placeholder}
            aria-label={placeholder}
            leading={<AiMark size={16} />}
            header={
              spot?.kind === "selection" ? (
                <span className="ai-chip ai-dock-context">
                  {spot.words === 1 ? "1 word selected" : `${spot.words} words selected`}
                  <button
                    type="button"
                    className="ai-dock-context-clear"
                    aria-label="Write at the caret instead"
                    title="Write at the caret instead"
                    onClick={() => {
                      setSpot(caretSpot());
                      prompt.current?.focus();
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : undefined
            }
          />
    </DockFrame>
  );
}
