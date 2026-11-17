"use client";

import { Button } from "@/ui/button";
import { Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock } from "./editor-context";

// KaTeX and its stylesheet are ~75 KB gzipped; only pages with an equation load them.
type Render = (latex: string, displayMode: boolean) => string;
let loaded: Render | null = null;
let loading: Promise<Render> | null = null;
function loadKatex(): Promise<Render> {
  loading ??= import("./katex-render").then((m) => {
    loaded = m.renderKatexHtml;
    return loaded;
  });
  return loading;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderKatex(latex: string, displayMode: boolean): string {
  if (loaded) return loaded(latex, displayMode);
  void loadKatex();
  return `<span style="color:var(--text-tertiary);font-family:var(--font-mono, monospace)">${escapeHtml(latex)}</span>`;
}

function useKatexReady(): void {
  const [, setReady] = useState(!!loaded);
  useEffect(() => {
    if (!loaded) void loadKatex().then(() => setReady(true));
  }, []);
}

export const Equation = createReactBlockSpec(
  {
    type: "equation",
    propSchema: { ...defaultProps, latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      useKatexReady();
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
              className="easel-hover my-1 w-full cursor-pointer rounded-[4px] px-2 py-3 text-center hover:bg-[var(--bg-hover)]"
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
              className="my-2 min-h-[48px] overflow-x-auto rounded-[6px] bg-[var(--bg-hover)] p-3 text-center"
              dangerouslySetInnerHTML={{ __html: renderKatex(draft, true) }}
            />
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-tertiary)]">
                Enter to save · Shift+Enter for a new line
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

function InlineEquationView({ latex }: { latex: string }) {
  useKatexReady();
  return (
    <span
      className="easel-hover rounded-[3px] px-1 hover:bg-[var(--bg-hover)]"
      dangerouslySetInnerHTML={{ __html: renderKatex(latex, false) }}
    />
  );
}

export const InlineEquation = createReactInlineContentSpec(
  {
    type: "inlineEquation",
    propSchema: { latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => <InlineEquationView latex={inlineContent.props.latex} />,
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
