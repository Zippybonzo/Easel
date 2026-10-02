import {
  type BlockNoteExtension,
  createBlockNoteExtension,
  createCheckListItemBlockSpec,
} from "@blocknote/core";

type Rule = NonNullable<BlockNoteExtension["inputRules"]>[number];

// BlockNote's "[] " and "[x] " rules are not anchored, so typing "see [] " mid-sentence
// turned the block into an empty to-do. Notion only converts at the start of a line.
export const anchorInputRule = (rule: Rule): Rule => ({
  ...rule,
  find: new RegExp(rule.find.source.startsWith("^") ? rule.find.source : `^${rule.find.source}`),
});

export function withInputRules(
  extensions: BlockNoteExtension[] | undefined,
  map: (rule: Rule) => Rule,
): BlockNoteExtension[] | undefined {
  return extensions?.map((extension) =>
    extension.inputRules?.length
      ? createBlockNoteExtension({
          key: (extension as unknown as { key: string }).key,
          keyboardShortcuts: extension.keyboardShortcuts,
          plugins: extension.plugins,
          inputRules: extension.inputRules.map(map),
        })
      : extension,
  );
}

const base = createCheckListItemBlockSpec();

export const CheckListItem = () => ({
  ...base,
  extensions: withInputRules(base.extensions, anchorInputRule),
});
