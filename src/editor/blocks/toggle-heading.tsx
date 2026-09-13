"use client";

import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

const SIZES: Record<string, string> = { "1": "30px", "2": "24px", "3": "20px" };

export const ToggleHeading = createReactBlockSpec(
  {
    type: "toggleHeading",
    propSchema: {
      ...defaultProps,
      level: { default: 1, values: [1, 2, 3] },
      collapsed: { default: false },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const [open, setOpen] = useState(!block.props.collapsed);
      return (
        <div className="flex items-start gap-1">
          <button
            type="button"
            contentEditable={false}
            aria-label={open ? "Collapse" : "Expand"}
            aria-expanded={open}
            className="mt-1.5 flex h-6 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            onClick={() => {
              setOpen((v) => !v);
              editor.updateBlock(block, { props: { collapsed: open } } as any);
            }}
          >
            <ChevronRight size={16} className="easel-toggle-chevron" data-open={open} />
          </button>
          <div
            ref={contentRef}
            className="min-w-0 flex-1 font-semibold"
            style={{
              fontSize: SIZES[String(block.props.level)],
              lineHeight: 1.3,
            }}
          />
        </div>
      );
    },
  },
);
