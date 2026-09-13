"use client";

import { notionColors } from "@/lib/colors";
import { IconPicker } from "@/ui/emoji-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";

export const Callout = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      ...defaultProps,
      icon: { default: "💡" },
      color: { default: "gray", values: [...notionColors] as string[] },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => (
      <div
        className="easel-callout"
        style={{ background: `var(--color-bg-${block.props.color})` }}
        data-color={block.props.color}
      >
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="easel-callout-icon rounded-[4px] hover:bg-[var(--bg-hover)]"
              aria-label="Change icon"
              contentEditable={false}
            >
              {block.props.icon}
            </button>
          </PopoverTrigger>
          <PopoverContent>
            <IconPicker
              onChange={(icon) => {
                if (icon?.type === "emoji")
                  editor.updateBlock(block, { props: { icon: icon.emoji } } as any);
              }}
            />
          </PopoverContent>
        </Popover>
        <div className="min-w-0 flex-1" ref={contentRef} />
      </div>
    ),
  },
);
