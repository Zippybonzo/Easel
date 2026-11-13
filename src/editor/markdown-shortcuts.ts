import { createBlockNoteExtension } from "@blocknote/core";
import { InputRule, inputRules } from "@tiptap/pm/inputrules";
import { markFreshBlock } from "./blocks/editor-context";

export const SINGLE_TILDE_STRIKE = /(?:^|[\s(])~([^~\s](?:[^~]*[^~\s])?)~$/;

function moveBelow(editor: any, blockId: string) {
  setTimeout(() => {
    const block = editor.getBlock(blockId);
    if (!block) return;
    const next = editor.getNextBlock?.(block);
    const empty = next && next.type === "paragraph" && !(next.content ?? []).length;
    if (empty) {
      editor.setTextCursorPosition(next, "start");
      return;
    }
    const [inserted] = editor.insertBlocks([{ type: "paragraph" }], block, "after");
    if (inserted) editor.setTextCursorPosition(inserted, "start");
  });
}

const strikeRule = new InputRule(SINGLE_TILDE_STRIKE, (state, match, start, end) => {
  const mark = state.schema.marks.strike;
  const text = match[1];
  if (!mark || !text) return null;
  const whole = match[0];
  const from = start + whole.indexOf("~");
  const $from = state.doc.resolve(from);
  if ($from.parent.type.spec.code) return null;
  const tr = state.tr.delete(from, end);
  tr.insert(from, state.schema.text(text, [...$from.marks(), mark.create()]));
  tr.removeStoredMark(mark);
  return tr;
});

export function markdownShortcutsExtension() {
  const extension = createBlockNoteExtension({
    key: "easel-markdown-shortcuts",
    // The "[ ] " rule below runs ahead of BlockNote's own (see the priority at the end).
    inputRules: [
      {
        find: /\[\s*\]\s$/,
        replace: () => ({ type: "checkListItem", props: { checked: false } }),
      },
      { find: /^>\s$/, replace: () => ({ type: "toggleListItem", props: {} }) },
      { find: /^["“”]\s$/, replace: () => ({ type: "quote", props: {} }) },
      {
        find: /^(?:---|—-|–-|___|\*\*\*)$/,
        replace: ({ editor }) => {
          const current = editor.getTextCursorPosition().block;
          if (current.type !== "paragraph") return undefined;
          moveBelow(editor, current.id);
          return { type: "divider", props: {} } as any;
        },
      },
      {
        find: /^\$\$\s$/,
        replace: ({ editor }) => {
          const current = editor.getTextCursorPosition().block;
          if (current.type !== "paragraph") return undefined;
          markFreshBlock(current.id);
          moveBelow(editor, current.id);
          return { type: "equation", props: { latex: "" } } as any;
        },
      },
    ],
    plugins: [inputRules({ rules: [strikeRule] })],
  });
  Object.defineProperty(extension, "priority", { value: 1000 });
  return extension;
}
