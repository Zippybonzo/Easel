"use client";

import { ChevronDown } from "@/ui/icons";
import { useBlockNoteEditor, useComponentsContext, useSelectedBlocks } from "@blocknote/react";
import { ALIGNMENTS, alignmentOf, canAlign, setAlignment } from "./align";
import { icon } from "./block-menu";

/** Left, centre and right for the selected blocks, from the formatting toolbar. */
export function AlignButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const blocks = useSelectedBlocks(editor) as any[];

  if (!editor.isEditable || !blocks.length || !blocks.every(canAlign)) return null;

  const current = alignmentOf(blocks[0]);
  const active = ALIGNMENTS.find((a) => a.value === current) ?? ALIGNMENTS[0];

  return (
    <Components.Generic.Menu.Root>
      <Components.Generic.Menu.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          data-test="align"
          label="Alignment"
          mainTooltip="Alignment"
          icon={icon(active.Icon)}
        >
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
        </Components.FormattingToolbar.Button>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown easel-align-menu">
        {ALIGNMENTS.map(({ value, label, Icon }) => (
          <Components.Generic.Menu.Item
            key={value}
            className="bn-menu-item"
            icon={icon(Icon)}
            checked={current === value ? true : undefined}
            onClick={() => {
              editor.focus();
              setAlignment(editor, blocks, value);
            }}
          >
            {label}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}
