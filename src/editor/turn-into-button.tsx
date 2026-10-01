"use client";

import { useBlockNoteEditor, useComponentsContext, useSelectedBlocks } from "@blocknote/react";
import { ChevronDown, Type } from "lucide-react";
import { TEXT_TYPES, TURN_INTO, icon, isTurnIntoActive } from "./block-menu";

// Replaces BlockNote's BlockTypeSelect. Its shadcn Select pins the list's viewport to the
// trigger's height, so in the formatting toolbar it opened as an empty 25px sliver. This is
// the block handle's "Turn into" list on the menu primitives the color button already uses.
export function TurnIntoButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const blocks = useSelectedBlocks(editor) as any[];

  if (!editor.isEditable || !blocks.length || !blocks.every((b) => TEXT_TYPES.has(b.type)))
    return null;

  const first = blocks[0];
  const current = TURN_INTO.find(([, type, p]) => isTurnIntoActive(first, type, p));
  const CurrentIcon = current?.[3] ?? Type;

  const turnInto = (type: string, p: Record<string, unknown>) => {
    editor.focus();
    editor.transact(() => {
      for (const block of blocks) editor.updateBlock(block, { type, props: p } as any);
    });
  };

  return (
    <Components.Generic.Menu.Root>
      <Components.Generic.Menu.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          data-test="turn-into"
          label="Turn into"
          mainTooltip="Turn into"
          icon={icon(CurrentIcon)}
        >
          {current?.[0] ?? "Turn into"}
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
        </Components.FormattingToolbar.Button>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown easel-turn-into">
        <Components.Generic.Menu.Label className="bn-menu-label">
          Turn into
        </Components.Generic.Menu.Label>
        {TURN_INTO.map(([label, type, p, Icon]) => (
          <Components.Generic.Menu.Item
            key={label}
            className="bn-menu-item"
            icon={icon(Icon)}
            checked={isTurnIntoActive(first, type, p) ? true : undefined}
            onClick={() => turnInto(type, p)}
          >
            {label}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}
