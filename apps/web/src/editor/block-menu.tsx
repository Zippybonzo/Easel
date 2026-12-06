"use client";

import { useAi } from "@/ai/context";
import { formatCombo, isMac } from "@/lib/keyboard";
import { inlineToPlain } from "@/lib/rich-text";
import { AiMark } from "@/ui/ai/mark";
import { useShell } from "@/ui/app/shell";
import { requestComment } from "@/ui/comments/compose-request";
import {
  AlignLeft,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightToLine,
  CopyPlus,
  Database,
  Link2,
  type LucideIcon,
  MessageSquareText,
  Palette,
  PanelTop,
  RefreshCw,
  Repeat2,
  Trash2,
} from "@/ui/icons";
import { useToast } from "@/ui/toast";
import {
  DragHandleMenu,
  type DragHandleMenuProps,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
} from "@blocknote/react";
import { blocksTarget } from "./ai/context";
import { aiController } from "./ai/controller";
import { ALIGNMENTS, alignmentOf, canAlign, setAlignment } from "./align";
import { useEaselEditorContext } from "./blocks/editor-context";
import { BlockColorMenuItem, isColorable } from "./color-menu";
import { HandleSubItem, HandleSubMenu } from "./handle-submenu";
import { canIndentBlock, indentBlock } from "./nesting";
import {
  TEXT_TYPES,
  TURN_INTO,
  TURN_INTO_SPECIAL,
  isTurnIntoActive,
  turnIntoCombo,
  turnIntoSpecial,
} from "./turn-into";
import { canTurnIntoDatabase, turnIntoDatabase } from "./turn-into-database";

export { TEXT_TYPES, TURN_INTO, TURN_INTO_SPECIAL, isTurnIntoActive };

const alignIndex = (block: any) => ALIGNMENTS.findIndex((a) => a.value === alignmentOf(block));

export const icon = (Icon: LucideIcon) => <Icon size={15} className="shrink-0" />;

function Shortcut({ combo }: { combo: string }) {
  return (
    <span className="ml-auto shrink-0 pl-4 text-[12px] text-[var(--text-tertiary)]">
      {formatCombo(combo)}
    </span>
  );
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
  whiteboard: "Whiteboard",
  grafana: "Grafana chart",
  pageBreak: "Page break",
  tabs: "Tabs",
};

export function blockLink(blockId: string) {
  return `${location.origin}${location.pathname}#block-${blockId}`;
}

/** Copies a link straight to the block, and says so: a copy with no answer feels like a miss. */
export async function copyBlockLink(
  blockId: string,
  toast: (message: string, options?: { tone?: "error" }) => unknown,
) {
  try {
    await navigator.clipboard.writeText(blockLink(blockId));
    toast("Link to block copied");
  } catch {
    toast("The link could not be copied", { tone: "error" });
  }
}

export function BlockHandleMenu(props: DragHandleMenuProps) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = props.block as any;
  const canTurnInto = TEXT_TYPES.has(block.type);

  const duplicate = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const { id: _id, ...rest } = JSON.parse(JSON.stringify(current));
    void _id;
    editor.insertBlocks([rest], current.id, "after");
  };

  const { openPanel } = useShell();
  const { toast } = useToast();
  const { pageId } = useEaselEditorContext();
  const ai = useAi();

  // Notion's first entry: rework this block (or every block picked with it) with AI.
  const canAsk =
    ai.can("writing") &&
    editor.isEditable &&
    aiController(editor).ready &&
    editor.schema.blockSchema[block.type]?.content === "inline" &&
    block.type !== "codeBlock" &&
    Array.isArray(block.content) &&
    block.content.length > 0;
  const askAi = () => {
    // After the menu has closed and handed focus back, so the prompt keeps it.
    requestAnimationFrame(() => {
      const target = blocksTarget(editor, block.id);
      if (target) aiController(editor).open({ mode: "write", target });
    });
  };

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

  const canIndentIn = editor.isEditable && canIndentBlock(editor, block.id, "in");
  const canIndentOut = editor.isEditable && canIndentBlock(editor, block.id, "out");
  const canChangeSource = block.type === "linkedDatabase" && !!block.props?.databaseId;
  const canComment = !!pageId && editor.isEditable;
  const canMakeDatabase =
    block.type === "table" && !!pageId && editor.isEditable && canTurnIntoDatabase([block]);
  const hasEditGroup =
    canTurnInto || canMakeDatabase || canIndentIn || canIndentOut || canChangeSource || canComment;
  const hasViewGroup =
    isColorable(block.type) ||
    block.type === "table" ||
    (block.type === "tabs" && editor.isEditable);

  return (
    <DragHandleMenu {...props}>
      <Components.Generic.Menu.Label className="bn-menu-label">
        {block.type === "heading"
          ? `${block.props?.isToggleable ? "Toggle heading" : "Heading"} ${block.props?.level ?? 1}`
          : (TURN_INTO.find(([, type]) => type === block.type)?.[0] ??
            BLOCK_LABELS[block.type] ??
            "Block")}
      </Components.Generic.Menu.Label>
      {canAsk ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item easel-ask-ai-item"
          icon={<AiMark size={15} />}
          onClick={askAi}
        >
          Ask AI
          <Shortcut combo="Mod+J" />
        </Components.Generic.Menu.Item>
      ) : null}
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={icon(Link2)}
        onClick={() => void copyBlockLink(block.id, toast)}
      >
        Copy link to block
        <Shortcut combo="Alt+Shift+L" />
      </Components.Generic.Menu.Item>
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={icon(CopyPlus)}
        onClick={duplicate}
      >
        Duplicate
        <Shortcut combo="Mod+D" />
      </Components.Generic.Menu.Item>
      {hasEditGroup ? <Components.Generic.Menu.Divider className="bn-menu-divider" /> : null}
      {canTurnInto ? (
        <HandleSubMenu label="Turn into" icon={icon(Repeat2)} className="easel-turn-into">
          {TURN_INTO.map(([label, type, p, Icon]) => (
            <HandleSubItem
              key={label}
              icon={icon(Icon)}
              checked={isTurnIntoActive(block, type, p)}
              shortcut={turnIntoCombo(label, isMac)}
              onSelect={() => editor.updateBlock(block.id, { type, props: p } as any)}
            >
              {label}
            </HandleSubItem>
          ))}
          {TURN_INTO_SPECIAL.filter(([, kind]) => kind !== "synced").map(([label, kind, Icon]) => (
            <HandleSubItem
              key={label}
              icon={icon(Icon)}
              shortcut={turnIntoCombo(label, isMac)}
              onSelect={() => void turnIntoSpecial(editor, block.id, kind, { pageId })}
            >
              {label}
            </HandleSubItem>
          ))}
        </HandleSubMenu>
      ) : null}
      {canMakeDatabase ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(Database)}
          onClick={() => {
            const current = editor.getBlock(block.id);
            if (current) void turnIntoDatabase(editor, [current], { pageId, toast });
          }}
        >
          Turn into database
        </Components.Generic.Menu.Item>
      ) : null}
      {canTurnInto && block.type !== "syncedBlock" ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(RefreshCw)}
          onClick={turnIntoSynced}
        >
          Turn into synced block
        </Components.Generic.Menu.Item>
      ) : null}
      {canIndentIn ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(ArrowRightToLine)}
          onClick={() => indentBlock(editor, block.id, "in")}
        >
          Indent
          <Shortcut combo="Mod+]" />
        </Components.Generic.Menu.Item>
      ) : null}
      {canIndentOut ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(ArrowLeftToLine)}
          onClick={() => indentBlock(editor, block.id, "out")}
        >
          Outdent
          <Shortcut combo="Mod+[" />
        </Components.Generic.Menu.Item>
      ) : null}
      {canChangeSource ? (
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
      {canComment ? (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          icon={icon(MessageSquareText)}
          onClick={comment}
        >
          Comment
          <Shortcut combo="Mod+Shift+M" />
        </Components.Generic.Menu.Item>
      ) : null}
      {hasViewGroup ? <Components.Generic.Menu.Divider className="bn-menu-divider" /> : null}
      <BlockColorMenuItem {...props} icon={icon(Palette)} />
      {canAlign(block) && editor.isEditable ? (
        <HandleSubMenu label="Align" icon={icon(ALIGNMENTS[alignIndex(block)].Icon)}>
          {ALIGNMENTS.map(({ value, label, Icon }) => (
            <HandleSubItem
              key={value}
              icon={icon(Icon)}
              checked={alignmentOf(block) === value}
              onSelect={() => setAlignment(editor, [block], value)}
            >
              {label.replace("Align ", "")}
            </HandleSubItem>
          ))}
        </HandleSubMenu>
      ) : null}
      {block.type === "tabs" && editor.isEditable ? <TabsOptions block={block} /> : null}
      <TableRowHeaderItem {...(props as any)}>Header row</TableRowHeaderItem>
      <TableColumnHeaderItem {...(props as any)}>Header column</TableColumnHeaderItem>
      <Components.Generic.Menu.Divider className="bn-menu-divider" />
      <Components.Generic.Menu.Item
        className="bn-menu-item easel-menu-danger"
        icon={icon(Trash2)}
        onClick={() => editor.removeBlocks([block.id])}
      >
        Delete
        <Shortcut combo="Del" />
      </Components.Generic.Menu.Item>
    </DragHandleMenu>
  );
}

function TabsOptions({ block }: { block: any }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const set = (props: Record<string, unknown>) => editor.updateBlock(block.id, { props } as any);
  const style = block.props?.tabStyle ?? "underline";
  const align = block.props?.align ?? "left";
  return (
    <>
      <HandleSubMenu label="Tab style" icon={icon(PanelTop)}>
        <HandleSubItem
          checked={style === "underline"}
          onSelect={() => set({ tabStyle: "underline" })}
        >
          Underline
        </HandleSubItem>
        <HandleSubItem checked={style === "pills"} onSelect={() => set({ tabStyle: "pills" })}>
          Pills
        </HandleSubItem>
      </HandleSubMenu>
      <HandleSubMenu label="Alignment" icon={icon(AlignLeft)}>
        <HandleSubItem checked={align === "left"} onSelect={() => set({ align: "left" })}>
          Left
        </HandleSubItem>
        <HandleSubItem checked={align === "center"} onSelect={() => set({ align: "center" })}>
          Center
        </HandleSubItem>
      </HandleSubMenu>
      <Components.Generic.Menu.Item
        className="bn-menu-item"
        icon={icon(ArrowLeftRight)}
        checked={!!block.props?.fullWidth}
        onClick={() => set({ fullWidth: !block.props?.fullWidth })}
      >
        Full-width tabs
      </Components.Generic.Menu.Item>
    </>
  );
}
