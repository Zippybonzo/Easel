"use client";

import { calloutIconVar, notionColors } from "@/lib/colors";
import { ColorGrid } from "@/ui/color-picker";
import { IconPicker } from "@/ui/emoji-picker";
import { Icon } from "@/ui/icon";
import { Palette } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { createBlockNoteExtension, defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";

const DEFAULT_EMOJI = "💡";

// Enter at the end of a callout's text starts a block inside the callout, as
// it does in Notion, so a callout can hold headings, lists and links.
const calloutEnter = createBlockNoteExtension({
  key: "callout-enter",
  keyboardShortcuts: {
    Enter: ({ editor }) => {
      const view = (editor as any).prosemirrorView;
      const selection = view?.state.selection;
      if (!selection?.empty) return false;
      const block = editor.getTextCursorPosition().block as any;
      if (block.type !== "callout") return false;
      const { $from } = selection;
      if ($from.parentOffset !== $from.parent.content.size) return false;
      const child = { type: "paragraph" } as any;
      if (block.children.length) editor.insertBlocks([child], block.children[0], "before");
      else editor.updateBlock(block, { children: [child] } as any);
      const first = (editor.getBlock(block.id) as any)?.children?.[0];
      if (first) editor.setTextCursorPosition(first, "start");
      return true;
    },
  },
});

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

      // The coloured box is drawn on the surrounding block (see page-themes.css)
      // so that nested blocks sit inside it.
      return (
        <div className="easel-callout-body group" data-color={color}>
          <Popover>
            <PopoverTrigger asChild disabled={!editable}>
              <button
                type="button"
                className="easel-callout-icon"
                style={iconStyle}
                aria-label={editable ? "Change icon" : undefined}
                aria-hidden={editable ? undefined : true}
                disabled={!editable}
                contentEditable={false}
              >
                {iconName ? (
                  <Icon name={iconName} size={20} />
                ) : (
                  <span className="easel-callout-emoji">{icon}</span>
                )}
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
                  className="easel-callout-color easel-hover-reveal"
                  aria-label="Change background color"
                  title="Background color"
                  contentEditable={false}
                >
                  <Palette size={14} aria-hidden />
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
  [calloutEnter],
);
