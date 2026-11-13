"use client";

import { type NotionColor, notionColors } from "@/lib/colors";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/ui/context-menu";
import { Check, Palette } from "@/ui/icons";
import {
  type DragHandleMenuProps,
  useBlockNoteEditor,
  useComponentsContext,
  useEditorContentOrSelectionChange,
  useSelectedBlocks,
} from "@blocknote/react";
import { type ReactNode, useState } from "react";
import { HandleSubItem, HandleSubLabel, HandleSubMenu, HandleSubSeparator } from "./handle-submenu";
import { type ColorChoice, type ColorKind, readLastUsed, rememberColor } from "./last-colors";

const NAMES: Record<NotionColor, string> = {
  default: "Default",
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

export const colorLabel = ({ kind, color }: ColorChoice) =>
  `${NAMES[color]} ${kind === "text" ? "text" : "background"}`;

const COLORABLE = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "toggleHeading",
  "quote",
  "callout",
]);

export const isColorable = (type: string) => COLORABLE.has(type);

export function ColorSwatch({ kind, color, size = 20 }: ColorChoice & { size?: number }) {
  return (
    <span
      className="easel-color-swatch"
      data-kind={kind}
      aria-hidden
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.62),
        ...(kind === "text"
          ? { color: `var(--color-text-${color})` }
          : {
              background: color === "default" ? "var(--bg-primary)" : `var(--color-bg-${color})`,
            }),
      }}
    >
      A
    </span>
  );
}

function blockColor(block: any, kind: ColorKind): NotionColor {
  if (kind === "background" && block.type === "callout") return block.props?.color ?? "gray";
  const value = kind === "text" ? block.props?.textColor : block.props?.backgroundColor;
  return (value as NotionColor) ?? "default";
}

function applyBlockColor(editor: any, blocks: any[], choice: ColorChoice) {
  rememberColor(choice);
  const run = () => {
    for (const block of blocks) {
      if (!COLORABLE.has(block.type)) continue;
      const props =
        choice.kind === "text"
          ? { textColor: choice.color }
          : block.type === "callout"
            ? { color: choice.color, backgroundColor: "default" }
            : { backgroundColor: choice.color };
      editor.updateBlock(block.id, { props } as any);
    }
  };
  if (typeof editor.transact === "function") editor.transact(run);
  else run();
}

export function ColorRows({
  current,
  onPick,
}: {
  current: { text: NotionColor; background: NotionColor };
  onPick: (choice: ColorChoice) => void;
}) {
  const [lastUsed] = useState(readLastUsed);
  const row = (choice: ColorChoice, key: string): ReactNode => (
    <HandleSubItem
      key={key}
      icon={<ColorSwatch {...choice} size={16} />}
      checked={current[choice.kind] === choice.color && key.startsWith("all")}
      onSelect={() => onPick(choice)}
    >
      {colorLabel(choice)}
    </HandleSubItem>
  );
  return (
    <>
      {lastUsed.length ? (
        <>
          <HandleSubLabel>Last used</HandleSubLabel>
          {lastUsed.map((choice) => row(choice, `last-${choice.kind}-${choice.color}`))}
          <HandleSubSeparator />
        </>
      ) : null}
      <HandleSubLabel>Text color</HandleSubLabel>
      {notionColors.map((color) => row({ kind: "text", color }, `all-text-${color}`))}
      <HandleSubSeparator />
      <HandleSubLabel>Background color</HandleSubLabel>
      {notionColors.map((color) => row({ kind: "background", color }, `all-bg-${color}`))}
    </>
  );
}

/** The "Color" item of the block handle menu. */
export function BlockColorMenuItem(props: DragHandleMenuProps & { icon?: ReactNode }) {
  const editor = useBlockNoteEditor<any, any, any>();
  const block = props.block as any;
  if (!COLORABLE.has(block.type)) return null;

  const targets = () => {
    const selected = (editor.getSelection()?.blocks ?? []) as any[];
    return selected.some((b) => b.id === block.id) ? selected : [block];
  };

  return (
    <HandleSubMenu label="Color" icon={props.icon} className="min-w-[220px] easel-color-menu">
      <ColorRows
        current={{ text: blockColor(block, "text"), background: blockColor(block, "background") }}
        onPick={(choice) => applyBlockColor(editor, targets(), choice)}
      />
    </HandleSubMenu>
  );
}

/** The "Color" submenu of the block right-click menu; renders nothing for blocks that can't be coloured. */
export function BlockColorContextItem({
  editor,
  getTargets,
}: { editor: any; getTargets: () => any[] }) {
  const [lastUsed] = useState(readLastUsed);
  const [blocks] = useState(() => getTargets().filter((b) => COLORABLE.has(b.type)));
  if (!blocks.length) return null;

  const first = blocks[0];
  const current = { text: blockColor(first, "text"), background: blockColor(first, "background") };
  const row = (choice: ColorChoice, key: string, showCheck: boolean) => (
    <ContextMenuItem
      key={key}
      icon={<ColorSwatch {...choice} size={16} />}
      onSelect={() => applyBlockColor(editor, blocks, choice)}
    >
      <span className="flex items-center">
        <span className="min-w-0 flex-1 truncate">{colorLabel(choice)}</span>
        {showCheck && current[choice.kind] === choice.color ? (
          <Check
            size={14}
            className="ml-2 shrink-0 text-[var(--text-secondary)]"
            aria-label="Current"
          />
        ) : null}
      </span>
    </ContextMenuItem>
  );

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<Palette size={15} />}>Color</ContextMenuSubTrigger>
      <ContextMenuSubContent className="min-w-[220px]">
        {lastUsed.length ? (
          <>
            <ContextMenuLabel>Last used</ContextMenuLabel>
            {lastUsed.map((c) => row(c, `last-${c.kind}-${c.color}`, false))}
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuLabel>Text color</ContextMenuLabel>
        {notionColors.map((color) => row({ kind: "text", color }, `text-${color}`, true))}
        <ContextMenuSeparator />
        <ContextMenuLabel>Background color</ContextMenuLabel>
        {notionColors.map((color) => row({ kind: "background", color }, `bg-${color}`, true))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** Formatting toolbar button that colours the selected text. */
export function TextColorButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const selected = useSelectedBlocks(editor);
  const read = () => {
    const styles = editor.getActiveStyles() as Record<string, string | undefined>;
    return {
      text: (styles.textColor as NotionColor) || "default",
      background: (styles.backgroundColor as NotionColor) || "default",
    };
  };
  const [current, setCurrent] = useState(read);
  useEditorContentOrSelectionChange(() => setCurrent(read()), editor);

  if (!editor.isEditable || !selected.some((b: any) => b.content !== undefined)) return null;

  const pick = (choice: ColorChoice) => {
    rememberColor(choice);
    const key = choice.kind === "text" ? "textColor" : "backgroundColor";
    if (choice.color === "default") editor.removeStyles({ [key]: choice.color } as any);
    else editor.addStyles({ [key]: choice.color } as any);
    setTimeout(() => editor.focus());
  };

  return (
    <Components.Generic.Menu.Root>
      <Components.Generic.Menu.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          label="Text color"
          mainTooltip="Text color"
          icon={
            <span
              className="easel-text-color-icon"
              style={{
                color: `var(--color-text-${current.text})`,
                background:
                  current.background === "default"
                    ? undefined
                    : `var(--color-bg-${current.background})`,
              }}
            >
              A
            </span>
          }
        />
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown bn-color-picker-dropdown easel-color-menu">
        <ColorRows current={current} onPick={pick} />
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}
