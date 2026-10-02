"use client";

import { Button } from "@/ui/button";
import { Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock } from "./editor-context";

function renderKatex(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode, throwOnError: false, output: "html" });
  } catch (e) {
    const message = String((e as Error).message).replace(
      /[&<>"']/g,
      (c) => `&#${c.charCodeAt(0)};`,
    );
    return `<span style="color:var(--danger)">${message}</span>`;
  }
}

export const Equation = createReactBlockSpec(
  {
    type: "equation",
    propSchema: { ...defaultProps, latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState(block.props.latex);
      const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
      useEffect(() => () => clearFreshBlock(block.id), [block.id]);
      useEffect(() => {
        if (open) setDraft(block.props.latex);
      }, [open, block.props.latex]);
      return (
        <Popover open={open} onOpenChange={(next) => setOpen(next && editor.isEditable)}>
          <PopoverTrigger asChild>
            <div
              contentEditable={false}
              className="my-1 w-full cursor-pointer rounded-[4px] px-2 py-3 text-center hover:bg-[var(--bg-hover)]"
              dangerouslySetInnerHTML={{
                __html: block.props.latex
                  ? renderKatex(block.props.latex, true)
                  : '<span style="color:var(--text-tertiary)">Add an equation</span>',
              }}
            />
          </PopoverTrigger>
          <PopoverContent className="w-[420px] p-3">
            <Textarea
              autoFocus
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  editor.updateBlock(block, { props: { latex: draft } } as any);
                  setOpen(false);
                }
              }}
              placeholder="E = mc^2"
              className="font-mono text-[13px]"
            />
            <div
              className="my-2 rounded-[4px] bg-[var(--bg-hover)] p-3 text-center"
              dangerouslySetInnerHTML={{ __html: renderKatex(draft, true) }}
            />
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-tertiary)]">
                Shift+Enter for a new line
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  editor.updateBlock(block, { props: { latex: draft } } as any);
                  setOpen(false);
                }}
              >
                Done
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      );
    },
  },
);

export const InlineEquation = createReactInlineContentSpec(
  {
    type: "inlineEquation",
    propSchema: { latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <span
        className="rounded-[3px] px-1 hover:bg-[var(--bg-hover)]"
        dangerouslySetInnerHTML={{ __html: renderKatex(inlineContent.props.latex, false) }}
      />
    ),
  },
);

export { renderKatex };

export const Divider = createReactBlockSpec(
  { type: "divider", propSchema: { ...defaultProps }, content: "none" },
  {
    render: () => (
      <div contentEditable={false} className="w-full py-1.5">
        <hr className="w-full border-t border-[var(--border-strong)]" />
      </div>
    ),
  },
);
