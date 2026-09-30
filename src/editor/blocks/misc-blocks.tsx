"use client";

import { Button } from "@/ui/button";
import { Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { useState } from "react";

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
      return (
        <Popover>
          <PopoverTrigger asChild>
            <div
              contentEditable={false}
              className="my-1 cursor-pointer rounded-[4px] px-2 py-3 text-center hover:bg-[var(--bg-hover)]"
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
              placeholder="E = mc^2"
              className="font-mono text-[13px]"
            />
            <div
              className="my-2 rounded-[4px] bg-[var(--bg-hover)] p-3 text-center"
              dangerouslySetInnerHTML={{ __html: renderKatex(draft, true) }}
            />
            <Button
              size="sm"
              variant="primary"
              onClick={() => editor.updateBlock(block, { props: { latex: draft } } as any)}
            >
              Done
            </Button>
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
      <div contentEditable={false} className="py-1.5">
        <hr className="border-t border-[var(--border-strong)]" />
      </div>
    ),
  },
);
