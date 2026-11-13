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

/** Notion's turn-into keys: ⌘⌥ and a digit on a Mac, Ctrl+Shift and a digit elsewhere. */
export const TURN_INTO_DIGITS: Record<string, string> = {
  Text: "0",
  "Heading 1": "1",
  "Heading 2": "2",
  "Heading 3": "3",
  "To-do list": "4",
  "Bulleted list": "5",
  "Numbered list": "6",
  "Toggle list": "7",
  Code: "8",
  Page: "9",
};

/** The shortcut hint for a Turn into entry, in `formatCombo` form. */
export function turnIntoCombo(label: string, mac: boolean): string | undefined {
  const digit = TURN_INTO_DIGITS[label];
  return digit ? `${mac ? "Mod+Alt" : "Mod+Shift"}+${digit}` : undefined;
}

type KeyLike = Pick<
  KeyboardEvent,
  "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
>;

/**
 * The Turn into entry a key press asks for, or null. Matched on the physical key, so it works
 * whatever the layout puts on the digit row. Ctrl+Alt is never used off a Mac: on Windows that
 * is AltGr, which types characters such as { and [ on many layouts.
 */
export function turnIntoFromKey(event: KeyLike, mac: boolean): string | null {
  if (event.isComposing) return null;
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code)?.[1];
  if (!digit) return null;
  const combo = mac
    ? event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey
    : event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
  if (!combo) return null;
  return Object.keys(TURN_INTO_DIGITS).find((label) => TURN_INTO_DIGITS[label] === digit) ?? null;
}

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
