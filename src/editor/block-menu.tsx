"use client";

import { inlineToPlain } from "@/lib/rich-text";
import { useShell } from "@/ui/app/shell";
import { requestComment } from "@/ui/comments/compose-request";
import {
  Copy,
  Database,
  Link2,
  type LucideIcon,
  MessageSquareText,
  Palette,
  RefreshCw,
  Repeat2,
  Trash2,
} from "@/ui/icons";
import {
  BlockColorsItem,
  DragHandleMenu,
  type DragHandleMenuProps,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
} from "@blocknote/react";
import type { ReactNode } from "react";
import { useEaselEditorContext } from "./blocks/editor-context";
import {
  TEXT_TYPES,
  TURN_INTO,
  TURN_INTO_SPECIAL,
  isTurnIntoActive,
  turnIntoSpecial,
} from "./turn-into";

export { TEXT_TYPES, TURN_INTO, TURN_INTO_SPECIAL, isTurnIntoActive };

export const icon = (Icon: LucideIcon) => <Icon size={16} className="shrink-0" />;

function Shortcut({ children }: { children: ReactNode }) {
  return <span className="ml-auto pl-4 text-[12px] text-[var(--text-tertiary)]">{children}</span>;
}

const BLOCK_LABELS: Record<string, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "File",
  pdf: "PDF",
  embed: "Embed",
  bookmark: "Web bookmark",
  table: "Table",
  divider: "Divider",
  equation: "Block equation",
  tableOfContents: "Table of contents",
  breadcrumb: "Breadcrumb",
  button: "Button",
  syncedBlock: "Synced block",
  childPage: "Page",
  linkToPage: "Link to page",
  pageEmbed: "Embedded page",
  childDatabase: "Database",
  linkedDatabase: "Linked database",
  chart: "Chart",
  formEmbed: "Form",
  pageBreak: "Page break",
};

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

  const turnIntoSynced = () => void turnIntoSpecial(editor, block.id, "synced", { pageId });

  return (
    <DragHandleMenu {...props}>
      <Components.Generic.Menu.Label className="bn-menu-label">
        {block.type === "heading"
          ? `${block.props?.isToggleable ? "Toggle heading" : "Heading"} ${block.props?.level ?? 1}`
          : (TURN_INTO.find(([, type]) => type === block.type)?.[0] ??
            BLOCK_LABELS[block.type] ??
            "Block")}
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
            {TURN_INTO_SPECIAL.filter(([, kind]) => kind !== "synced").map(
              ([label, kind, Icon]) => (
                <Components.Generic.Menu.Item
                  key={label}
                  className="bn-menu-item"
                  icon={icon(Icon)}
                  onClick={() => void turnIntoSpecial(editor, block.id, kind, { pageId })}
                >
                  {label}
                </Components.Generic.Menu.Item>
              ),
            )}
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
