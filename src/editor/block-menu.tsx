"use client";

import { inlineToPlain } from "@/lib/rich-text";
import { useShell } from "@/ui/app/shell";
import { requestComment } from "@/ui/comments/compose-request";
import {
  BlockColorsItem,
  DragHandleMenu,
  type DragHandleMenuProps,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
} from "@blocknote/react";
import {
  CheckSquare,
  Code2,
  Copy,
  Database,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Info,
  Link2,
  List,
  ListCollapse,
  ListOrdered,
  type LucideIcon,
  MessageSquareText,
  Palette,
  Quote,
  RefreshCw,
  Repeat2,
  Trash2,
  Type,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEaselEditorContext } from "./blocks/editor-context";

export const TURN_INTO: [string, string, Record<string, unknown>, LucideIcon][] = [
  ["Text", "paragraph", {}, Type],
  ["Heading 1", "heading", { level: 1, isToggleable: false }, Heading1],
  ["Heading 2", "heading", { level: 2, isToggleable: false }, Heading2],
  ["Heading 3", "heading", { level: 3, isToggleable: false }, Heading3],
  ["Heading 4", "heading", { level: 4, isToggleable: false }, Heading4],
  ["Bulleted list", "bulletListItem", {}, List],
  ["Numbered list", "numberedListItem", {}, ListOrdered],
  ["To-do list", "checkListItem", {}, CheckSquare],
  ["Toggle list", "toggleListItem", {}, ListCollapse],
  ["Toggle heading 1", "heading", { level: 1, isToggleable: true }, Heading1],
  ["Toggle heading 2", "heading", { level: 2, isToggleable: true }, Heading2],
  ["Toggle heading 3", "heading", { level: 3, isToggleable: true }, Heading3],
  ["Quote", "quote", {}, Quote],
  ["Callout", "callout", { icon: "💡", color: "gray" }, Info],
  ["Code", "codeBlock", {}, Code2],
];

export const TEXT_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "callout",
  "codeBlock",
  "toggleHeading",
]);

export const icon = (Icon: LucideIcon) => (
  <Icon size={16} strokeWidth={1.75} className="shrink-0" />
);

function Shortcut({ children }: { children: ReactNode }) {
  return <span className="ml-auto pl-4 text-[12px] text-[var(--text-tertiary)]">{children}</span>;
}

export const isTurnIntoActive = (block: any, type: string, p: Record<string, unknown>) =>
  block.type === type &&
  Object.entries(p).every(([k, v]) =>
    k === "isToggleable" ? !!block.props?.[k] === v : k === "level" ? block.props?.[k] === v : true,
  );

export function blockLink(blockId: string) {
  return `${location.origin}${location.pathname}#block-${blockId}`;
}

export function BlockHandleMenu(props: DragHandleMenuProps) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = props.block as any;
  const canTurnInto = TEXT_TYPES.has(block.type);
  const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";

  const duplicate = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const { id: _id, ...rest } = JSON.parse(JSON.stringify(current));
    void _id;
    editor.insertBlocks([rest], current.id, "after");
  };

  const { openPanel } = useShell();
  const { pageId } = useEaselEditorContext();

  const comment = () => {
    if (!pageId) return;
    openPanel("comments");
    requestComment({
      kind: "compose",
      pageId,
      blockId: block.id,
      quote: inlineToPlain(block.content).slice(0, 280),
    });
  };

  const turnIntoSynced = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const { id: _id, ...rest } = JSON.parse(JSON.stringify(current));
    void _id;
    editor.replaceBlocks([current.id], [
      { type: "syncedBlock", props: {}, children: [rest] },
    ] as any);
  };

  return (
    <DragHandleMenu {...props}>
      <Components.Generic.Menu.Label className="bn-menu-label">
        {block.type === "heading"
          ? `${block.props?.isToggleable ? "Toggle heading" : "Heading"} ${block.props?.level ?? 1}`
          : (TURN_INTO.find(([, type]) => type === block.type)?.[0] ?? "Block")}
      </Components.Generic.Menu.Label>
      {canTurnInto ? (
        <Components.Generic.Menu.Root position="right" sub>
          <Components.Generic.Menu.Trigger sub>
            <Components.Generic.Menu.Item className="bn-menu-item" subTrigger icon={icon(Repeat2)}>
              Turn into
            </Components.Generic.Menu.Item>
          </Components.Generic.Menu.Trigger>
          <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown easel-turn-into">
            {TURN_INTO.map(([label, type, p, Icon]) => (
              <Components.Generic.Menu.Item
                key={label}
                className="bn-menu-item"
                icon={icon(Icon)}
                checked={isTurnIntoActive(block, type, p) ? true : undefined}
                onClick={() => editor.updateBlock(block.id, { type, props: p } as any)}
              >
                {label}
              </Components.Generic.Menu.Item>
            ))}
          </Components.Generic.Menu.Dropdown>
        </Components.Generic.Menu.Root>
      ) : null}
      <BlockColorsItem {...props}>
        <span className="flex items-center gap-2">
          {icon(Palette)}
          Color
        </span>
      </BlockColorsItem>
      <TableRowHeaderItem {...(props as any)}>Header row</TableRowHeaderItem>
      <TableColumnHeaderItem {...(props as any)}>Header column</TableColumnHeaderItem>
      <Components.Generic.Menu.Divider className="bn-menu-divider" />
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={icon(Link2)}
        onClick={() => void navigator.clipboard.writeText(blockLink(block.id)).catch(() => {})}
      >
        Copy link to block
        <Shortcut>{mod === "⌘" ? "⌥⇧L" : "Alt+Shift+L"}</Shortcut>
      </Components.Generic.Menu.Item>
      <Components.Generic.Menu.Item className="bn-menu-item" icon={icon(Copy)} onClick={duplicate}>
        Duplicate
        <Shortcut>{mod}D</Shortcut>
      </Components.Generic.Menu.Item>
      {canTurnInto && block.type !== "syncedBlock" ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(RefreshCw)}
          onClick={turnIntoSynced}
        >
          Turn into synced block
        </Components.Generic.Menu.Item>
      ) : null}
      {block.type === "linkedDatabase" && block.props?.databaseId ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(Database)}
          onClick={() =>
            editor.updateBlock(block.id, {
              props: { databaseId: "", viewId: "", title: "" },
            } as any)
          }
        >
          Change data source
        </Components.Generic.Menu.Item>
      ) : null}
      {pageId && editor.isEditable ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(MessageSquareText)}
          onClick={comment}
        >
          Comment
          <Shortcut>{mod}⇧M</Shortcut>
        </Components.Generic.Menu.Item>
      ) : null}
      <Components.Generic.Menu.Divider className="bn-menu-divider" />
      <Components.Generic.Menu.Item
        className="bn-menu-item easel-menu-danger"
        icon={icon(Trash2)}
        onClick={() => editor.removeBlocks([block.id])}
      >
        Delete
        <Shortcut>Del</Shortcut>
      </Components.Generic.Menu.Item>
    </DragHandleMenu>
  );
}
