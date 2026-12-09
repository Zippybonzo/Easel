"use client";

import { createTypewriter, streamAi } from "@/ai/client";
import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { AiMark, AiPromptBox, type AiPromptBoxHandle, AiThinking } from "@/ui/ai";
import { Copy, MoreHorizontal, Pencil, RefreshCw, Trash2, Unlink } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { clearFreshBlock, isFreshBlock, useEaselEditorContext } from "../blocks/editor-context";
import { cleanResult } from "./clean";
import { pageText, todayText } from "./context";
import { LiveWriter, clearPending } from "./live";

/**
 * An AI block: a standing prompt and, under it, what it last produced. The content is ordinary
 * child blocks, so it is shared, searchable, exported and published like anything else, and
 * nothing is generated when someone merely looks at it: only Generate and Refresh cost tokens.
 * Its props remember the prompt, when it last ran and for whom.
 */

export const AI_BLOCK_STARTERS = [
  "Summarise this page",
  "List open questions",
  "Action items",
  "Key decisions",
] as const;

const withoutIds = (blocks: any[]): any[] =>
  blocks.map(({ id: _id, children, ...rest }) => ({
    ...rest,
    children: withoutIds(children ?? []),
  }));

const hasContent = (block: any) =>
  (block.children ?? []).some(
    (child: any) =>
      child.type !== "paragraph" ||
      (Array.isArray(child.content) && child.content.length > 0) ||
      child.children?.length,
  );

type Phase = "idle" | "prompt" | "running" | "error";

function AiBlockView({ block, editor }: { block: any; editor: any }) {
  const ai = useAi();
  const { pageId, userId, userName, awareness } = useEaselEditorContext();
  const { toast } = useToast();
  const editable = !!editor.isEditable;
  const canGenerate = editable && ai.can("blocks") && !!pageId;
  const prompt: string = block.props.prompt ?? "";
  const filled = hasContent(block);
  const [phase, setPhase] = useState<Phase>(() =>
    canGenerate && (isFreshBlock(block.id) || (!prompt && !filled)) ? "prompt" : "idle",
  );
  const [draft, setDraft] = useState(prompt);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef("");
  const abort = useRef<AbortController | null>(null);
  const box = useRef<AiPromptBoxHandle>(null);
  const fresh = useRef(isFreshBlock(block.id));

  useEffect(() => {
    if (fresh.current) clearFreshBlock(block.id);
  }, [block.id]);
  useEffect(
    () => () => {
      abort.current?.abort();
      if (flushTimer.current) clearTimeout(flushTimer.current);
      writer.current?.finish();
    },
    [],
  );
  useEffect(() => {
    if (phase !== "prompt") setDraft(prompt);
  }, [prompt, phase]);

  const writer = useRef<LiveWriter | null>(null);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [written, setWritten] = useState(false);

  /** Writes what has arrived into the block's content, for everyone on the page. */
  const flush = useCallback((final: boolean) => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = null;
    const live = writer.current;
    if (!live) return;
    const markdown = cleanResult(textRef.current, { partial: !final });
    if (!markdown.trim()) return;
    if (live.write(markdown)) {
      setWritten(true);
      live.showCursor(!final);
    }
  }, []);

  /** Settles the result: marks cleared and the run recorded, in the same undo step. */
  const settle = useCallback(
    (nextPrompt: string) => {
      const live = writer.current;
      writer.current = null;
      if (!live) return;
      try {
        if (editor.getBlock(block.id)) {
          clearPending(editor, live.key);
          editor.updateBlock(block.id, {
            props: {
              prompt: nextPrompt,
              generatedAt: new Date().toISOString(),
              generatedBy: userId ?? "",
              generatedByName: userName ?? "",
            },
          });
        }
      } finally {
        live.finish();
      }
    },
    [editor, block.id, userId, userName],
  );

  const fail = useCallback((message: string) => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = null;
    // Half a refresh is worse than the last good one: put the block back as it was.
    writer.current?.revert();
    writer.current = null;
    setWritten(false);
    setPhase("error");
    setError(message);
  }, []);

  const generate = useCallback(
    async (value: string) => {
      const instruction = value.trim();
      if (!instruction || !pageId) return;
      abort.current?.abort();
      writer.current?.revert();
      const controller = new AbortController();
      abort.current = controller;
      const live = new LiveWriter({
        editor,
        awareness: awareness ?? null,
        target: { kind: "caret", blockId: block.id, empty: false },
        container: block.id,
      });
      live.begin();
      writer.current = live;
      setError(null);
      setWritten(false);
      textRef.current = "";
      setText("");
      setPhase("running");
      const typewriter = createTypewriter((chunk) => {
        if (abort.current !== controller) return;
        textRef.current += chunk;
        setText(textRef.current);
        if (!flushTimer.current)
          flushTimer.current = setTimeout(() => {
            flushTimer.current = null;
            flush(false);
          }, 90);
      });
      try {
        const outcome = await streamAi(
          "/api/ai/write",
          {
            pageId,
            action: "block",
            instruction,
            context: pageText(editor, { exclude: block.id }),
            today: todayText(),
          },
          {
            signal: controller.signal,
            onEvent: (event) => {
              if (event.t === "text") typewriter.push(event.v);
            },
          },
        );
        if (abort.current !== controller) return;
        if (outcome.finish === "error") {
          typewriter.flush();
          abort.current = null;
          fail(
            outcome.error?.code === "internal" || !outcome.error?.message
              ? "The AI model didn’t answer. Try again in a moment."
              : outcome.error.message,
          );
          return;
        }
        await typewriter.done();
        if (abort.current !== controller) return;
        abort.current = null;
        textRef.current = outcome.text;
        if (!cleanResult(outcome.text).trim()) {
          fail("AI didn’t write anything for that prompt. Try rewording it.");
          return;
        }
        flush(true);
        settle(instruction);
        setText("");
        setPhase("idle");
      } catch (caught) {
        typewriter.flush();
        if (abort.current !== controller) return;
        abort.current = null;
        fail(
          caught instanceof ApiError && caught.code !== "internal"
            ? caught.message
            : "Something went wrong. Try again.",
        );
      }
    },
    [pageId, editor, block.id, awareness, flush, settle, fail],
  );

  const stop = () => {
    const controller = abort.current;
    abort.current = null;
    controller?.abort();
    // What was written so far is kept: it is a result like any other, and can be refreshed.
    if (cleanResult(textRef.current).trim()) {
      flush(true);
      settle(draft.trim() || prompt);
    } else {
      writer.current?.revert();
      writer.current = null;
    }
    setText("");
    setPhase(prompt || filled ? "idle" : "prompt");
  };

  useEffect(() => {
    if (phase !== "running") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const generatedAt: string = block.props.generatedAt ?? "";
  const generatedBy: string = block.props.generatedByName ?? "";
  const meta = generatedAt
    ? `${generatedBy ? `${generatedBy}, ` : ""}${relativeTime(generatedAt)}`
    : null;

  const copy = async () => {
    try {
      const current = editor.getBlock(block.id);
      const md = String(editor.blocksToMarkdownLossy(current?.children ?? []) ?? "");
      await navigator.clipboard.writeText(md);
      toast("Copied");
    } catch {
      toast("Couldn’t copy", { tone: "error" });
    }
  };

  const unwrap = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const children = current.children?.length
      ? withoutIds(current.children)
      : [{ type: "paragraph" }];
    editor.replaceBlocks([current.id], children);
  };

  const working = phase === "running";
  const showPrompt = canGenerate && (phase === "prompt" || (phase === "error" && !filled));
  const waiting = working && !written && !cleanResult(text, { partial: true }).trim();

  // Read-only or AI off: just the content, which BlockNote draws as the block's children.
  if (!editable)
    return <div className="ai-block" data-readonly data-empty={!filled || undefined} />;

  return (
    <div
      className="ai-block"
      data-generating={working || undefined}
      data-empty={!filled || undefined}
      data-inline-composer=""
      contentEditable={false}
      onMouseDown={(event) => {
        if ((event.target as Element).closest("button, textarea, input, a"))
          event.stopPropagation();
      }}
    >
      {!showPrompt ? (
        <div className={cn("ai-block-header", (working || !filled) && "ai-block-header--pinned")}>
          <AiMark size={14} working={working} />
          {canGenerate ? (
            <button
              type="button"
              className="ai-block-prompt"
              title="Edit prompt"
              onClick={() => {
                setDraft(prompt);
                setPhase("prompt");
              }}
            >
              {prompt || "AI block"}
            </button>
          ) : (
            <span className="ai-block-prompt ai-block-prompt--static">{prompt || "AI block"}</span>
          )}
          {meta && !working ? <span className="ai-block-meta">{meta}</span> : null}
          <span className="flex-1" />
          {canGenerate ? (
            working ? (
              <button type="button" className="ai-block-action" onClick={stop}>
                <span className="h-[8px] w-[8px] rounded-[2px] bg-current" aria-hidden />
                Stop
              </button>
            ) : prompt ? (
              <Tooltip label="Generate again from the page as it is now">
                <button
                  type="button"
                  className="ai-block-action"
                  onClick={() => void generate(prompt)}
                >
                  <RefreshCw size={14} />
                  {filled ? "Refresh" : "Generate"}
                </button>
              </Tooltip>
            ) : null
          ) : null}
          {!working ? (
            <Menu>
              <MenuTrigger asChild>
                <button type="button" className="ai-block-icon" aria-label="AI block options">
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
              <MenuContent align="end">
                {canGenerate ? (
                  <MenuItem
                    icon={<Pencil size={15} />}
                    onSelect={() => {
                      setDraft(prompt);
                      setPhase("prompt");
                    }}
                  >
                    Edit prompt
                  </MenuItem>
                ) : null}
                <MenuItem icon={<Copy size={15} />} onSelect={() => void copy()} disabled={!filled}>
                  Copy content
                </MenuItem>
                <MenuItem icon={<Unlink size={15} />} onSelect={unwrap} disabled={!filled}>
                  Turn into regular blocks
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={<Trash2 size={15} />}
                  destructive
                  onSelect={() => editor.removeBlocks([block.id])}
                >
                  Delete
                </MenuItem>
              </MenuContent>
            </Menu>
          ) : null}
        </div>
      ) : null}

      {showPrompt ? (
        <div className="ai-block-ask ai-rise">
          <AiPromptBox
            ref={box}
            flat
            value={draft}
            onChange={setDraft}
            onSubmit={(value) => void generate(value)}
            onEscape={() => {
              if (prompt || filled) {
                setDraft(prompt);
                setPhase("idle");
              } else box.current?.element?.blur();
            }}
            autoFocus={fresh.current || phase === "prompt"}
            placeholder="What should this block show? It reads the page each time it runs."
            leading={<AiMark size={16} />}
            submitLabel="Generate"
            header={
              !draft.trim() ? (
                <div className="flex flex-wrap gap-1 pb-0.5">
                  {AI_BLOCK_STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      className="ai-starter"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setDraft(starter);
                        void generate(starter);
                      }}
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              ) : null
            }
          />
          {error ? (
            <div className="ai-writing-error" role="alert">
              <span className="min-w-0 flex-1">{error}</span>
              <button
                type="button"
                className="ai-writing-link"
                onClick={() => void generate(draft)}
              >
                Try again
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {working ? (
        <div className="ai-block-preview" aria-live="polite" aria-busy>
          <div className="ai-progress" aria-hidden />
          {waiting ? <AiThinking label="Reading the page" className="py-1" /> : null}
        </div>
      ) : null}

      {phase === "error" && filled && error ? (
        <div className="ai-writing-error" role="alert">
          <AiMark size={15} tone="current" className="shrink-0 opacity-70" />
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" className="ai-writing-link" onClick={() => void generate(prompt)}>
            Try again
          </button>
        </div>
      ) : null}

      {!filled && !canGenerate && !working ? (
        <p className="ai-block-off">
          {ai.can("blocks")
            ? "This AI block hasn’t been generated yet."
            : "AI blocks are turned off in this workspace."}
        </p>
      ) : null}
    </div>
  );
}

export const AiBlock = createReactBlockSpec(
  {
    type: "aiBlock",
    propSchema: {
      ...defaultProps,
      prompt: { default: "" },
      generatedAt: { default: "" },
      generatedBy: { default: "" },
      generatedByName: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <AiBlockView block={block} editor={editor} />,
  },
);
