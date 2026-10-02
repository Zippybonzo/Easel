import { apiPost, apiPut } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import {
  CheckSquare,
  Code2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Info,
  List,
  ListCollapse,
  ListOrdered,
  type LucideIcon,
  Quote,
  RefreshCw,
  Sigma,
  Type,
} from "@/ui/icons";

export type TurnIntoOption = [
  label: string,
  type: string,
  props: Record<string, unknown>,
  icon: LucideIcon,
];

export const TURN_INTO: TurnIntoOption[] = [
  ["Text", "paragraph", {}, Type],
  ["Heading 1", "heading", { level: 1, isToggleable: false }, Heading1],
  ["Heading 2", "heading", { level: 2, isToggleable: false }, Heading2],
  ["Heading 3", "heading", { level: 3, isToggleable: false }, Heading3],
  ["Heading 4", "heading", { level: 4, isToggleable: false }, Heading4],
  ["Bulleted list", "bulletListItem", {}, List],
  ["Numbered list", "numberedListItem", {}, ListOrdered],
  ["To-do list", "checkListItem", {}, CheckSquare],
  ["Toggle list", "toggleListItem", {}, ListCollapse],
  ["Code", "codeBlock", {}, Code2],
  ["Quote", "quote", {}, Quote],
  ["Callout", "callout", { icon: "💡", color: "gray" }, Info],
  ["Toggle heading 1", "heading", { level: 1, isToggleable: true }, Heading1],
  ["Toggle heading 2", "heading", { level: 2, isToggleable: true }, Heading2],
  ["Toggle heading 3", "heading", { level: 3, isToggleable: true }, Heading3],
  ["Toggle heading 4", "heading", { level: 4, isToggleable: true }, Heading4],
];

export const TURN_INTO_SPECIAL: [
  label: string,
  kind: "page" | "equation" | "synced",
  icon: LucideIcon,
][] = [
  ["Page", "page", FileText],
  ["Block equation", "equation", Sigma],
  ["Synced block", "synced", RefreshCw],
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

export const isTurnIntoActive = (block: any, type: string, p: Record<string, unknown>) =>
  block.type === type &&
  Object.entries(p).every(([k, v]) =>
    k === "isToggleable" ? !!block.props?.[k] === v : k === "level" ? block.props?.[k] === v : true,
  );

const stripIds = (block: any): any => {
  const { id: _id, children, ...rest } = block;
  void _id;
  return { ...rest, children: (children ?? []).map(stripIds) };
};

export async function turnIntoSpecial(
  editor: any,
  blockId: string,
  kind: "page" | "equation" | "synced",
  context: { pageId: string | null },
): Promise<void> {
  const current = editor.getBlock(blockId);
  if (!current) return;
  const text = inlineToPlain(current.content).trim();
  if (kind === "equation") {
    editor.replaceBlocks(
      [current.id],
      [{ type: "equation", props: { latex: text }, children: current.children ?? [] }],
    );
    return;
  }
  if (kind === "synced") {
    const copy = JSON.parse(JSON.stringify(current));
    editor.replaceBlocks(
      [current.id],
      [{ type: "syncedBlock", props: {}, children: [stripIds(copy)] }],
    );
    return;
  }
  if (!context.pageId) return;
  const page = await apiPost<{ id: string }>("/api/pages", {
    parentType: "page",
    parentId: context.pageId,
    title: text.slice(0, 2000),
  });
  const children = JSON.parse(JSON.stringify(current.children ?? [])).map(stripIds);
  if (children.length) await apiPut(`/api/pages/${page.id}/document`, { blocks: children });
  const latest = editor.getBlock(blockId);
  if (latest)
    editor.replaceBlocks(
      [latest.id],
      [{ type: "childPage", props: { pageId: page.id, title: text || "Untitled" } }],
    );
  window.dispatchEvent(new Event("easel:sidebar-refresh"));
}
