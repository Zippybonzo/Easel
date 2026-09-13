"use client";

import { calloutIconVar, notionColors } from "@/lib/colors";
import { ColorGrid } from "@/ui/color-picker";
import { IconPicker } from "@/ui/emoji-picker";
import { Icon } from "@/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { Palette } from "lucide-react";

const DEFAULT_EMOJI = "💡";

export const Callout = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      ...defaultProps,
      // Emoji glyph. Kept even when a Lucide icon is chosen so plain-text
      // exports (markdown) still have something to show.
      icon: { default: DEFAULT_EMOJI },
      // Lucide component name. Non-empty means it wins over `icon`.
      iconName: { default: "" },
      // Optional icon colour override; empty means "follow the callout colour".
      iconColor: { default: "", values: ["", ...notionColors] as string[] },
      color: { default: "gray", values: [...notionColors] as string[] },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const { color, icon, iconName, iconColor } = block.props;
      const editable = editor.isEditable;
      const update = (props: Record<string, unknown>) =>
        editor.updateBlock(block, { props } as any);
      // Only tint Lucide icons: a few emoji have monochrome text
      // presentations that would pick the colour up too.
      const iconStyle = iconName ? { color: calloutIconVar(iconColor || color) } : undefined;

      return (
        <div
          className="easel-callout group"
          style={{ background: `var(--color-bg-${color})` }}
          data-color={color}
        >
          <Popover>
            <PopoverTrigger asChild disabled={!editable}>
              <button
                type="button"
                className="easel-callout-icon rounded-[4px] enabled:hover:bg-[var(--bg-hover)]"
                style={iconStyle}
                aria-label="Change icon"
                disabled={!editable}
                contentEditable={false}
              >
                {iconName ? <Icon name={iconName} size={20} /> : icon}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[400px]">
              <IconPicker
                allowedTabs={["Icons", "Emoji"]}
                value={
                  iconName ? { type: "lucide", name: iconName } : { type: "emoji", emoji: icon }
                }
                onRemove={() => update({ icon: DEFAULT_EMOJI, iconName: "", iconColor: "" })}
                onChange={(picked) => {
                  if (picked?.type === "emoji") update({ icon: picked.emoji, iconName: "" });
                  // A colour of "default" from the picker means "no override",
                  // so the icon keeps tracking the callout's own colour.
                  else if (picked?.type === "lucide")
                    update({
                      iconName: picked.name,
                      iconColor: picked.color && picked.color !== "default" ? picked.color : "",
                    });
                }}
              />
            </PopoverContent>
          </Popover>

          <div className="min-w-0 flex-1" ref={contentRef} />

          {editable ? (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="easel-callout-color opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                  aria-label="Change background colour"
                  title="Background colour"
                  contentEditable={false}
                >
                  <Palette size={14} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[176px]">
                <ColorGrid value={color} onSelect={(c) => update({ color: c })} />
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      );
    },
  },
);
