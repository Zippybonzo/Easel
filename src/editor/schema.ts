import { codeBlockOptions } from "@blocknote/code-block";
import {
  BlockNoteSchema,
  createCodeBlockSpec,
  createPageBreakBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { multiColumnDropCursor, withMultiColumn } from "@blocknote/xl-multi-column";
import {
  ActionButton,
  Bookmark,
  Breadcrumb,
  Callout,
  ChartBlock,
  ChildDatabase,
  ChildPage,
  Divider,
  Embed,
  Equation,
  FormEmbed,
  InlineEquation,
  LinkToPage,
  LinkedDatabase,
  Mention,
  PageEmbed,
  SyncedBlock,
  TableOfContents,
  ToggleHeading,
} from "./blocks";

export const easelSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock: createCodeBlockSpec({ ...(codeBlockOptions as any), defaultLanguage: "text" }),
    pageBreak: createPageBreakBlockSpec(),
    divider: Divider(),
    callout: Callout(),
    toggleHeading: ToggleHeading(),
    childPage: ChildPage(),
    linkToPage: LinkToPage(),
    pageEmbed: PageEmbed(),
    childDatabase: ChildDatabase(),
    linkedDatabase: LinkedDatabase(),
    chart: ChartBlock(),
    embed: Embed(),
    bookmark: Bookmark(),
    equation: Equation(),
    tableOfContents: TableOfContents(),
    breadcrumb: Breadcrumb(),
    syncedBlock: SyncedBlock(),
    button: ActionButton(),
    formEmbed: FormEmbed(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    mention: Mention,
    inlineEquation: InlineEquation,
  },
  styleSpecs: { ...defaultStyleSpecs },
});

export const easelSchemaWithColumns = withMultiColumn(easelSchema);

export type EaselSchema = typeof easelSchemaWithColumns;

export const formSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    image: defaultBlockSpecs.image,
    divider: Divider(),
    callout: Callout(),
    equation: Equation(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, inlineEquation: InlineEquation },
  styleSpecs: { ...defaultStyleSpecs },
});

export { multiColumnDropCursor };
