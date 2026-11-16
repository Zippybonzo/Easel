import {
  BlockNoteSchema,
  createPageBreakBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { multiColumnDropCursor, withMultiColumn } from "@blocknote/xl-multi-column";
import { AgentEmbed } from "./ai/agent-embed";
import { AiBlock } from "./ai/ai-block";
import { AiImageBlock } from "./ai/image-block";
import { AiPendingStyle } from "./ai/pending-style";
import {
  ActionButton,
  Bookmark,
  Breadcrumb,
  Callout,
  ChartBlock,
  ChildDatabase,
  ChildPage,
  CodeBlock,
  Divider,
  Embed,
  Equation,
  FormEmbed,
  InlineEquation,
  LinkToPage,
  LinkedBase,
  LinkedDatabase,
  Mention,
  PageEmbed,
  Pdf,
  SyncedBlock,
  TableOfContents,
  ToggleHeading,
  Whiteboard,
} from "./blocks";
import { CheckListItem } from "./blocks/check-list";
import { GrafanaBlock } from "./blocks/grafana/grafana-block";
import { Tab, Tabs } from "./blocks/tabs-block";
import { ToggleListItem } from "./blocks/toggle-list";

export const easelSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    checkListItem: CheckListItem(),
    toggleListItem: ToggleListItem(),
    codeBlock: CodeBlock(),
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
    linkedBase: LinkedBase(),
    embed: Embed(),
    bookmark: Bookmark(),
    pdf: Pdf(),
    equation: Equation(),
    tableOfContents: TableOfContents(),
    breadcrumb: Breadcrumb(),
    syncedBlock: SyncedBlock(),
    button: ActionButton(),
    formEmbed: FormEmbed(),
    whiteboard: Whiteboard(),
    grafana: GrafanaBlock(),
    tabs: Tabs(),
    tab: Tab(),
    aiBlock: AiBlock(),
    aiImage: AiImageBlock(),
    agentEmbed: AgentEmbed(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    mention: Mention,
    inlineEquation: InlineEquation,
  },
  styleSpecs: { ...defaultStyleSpecs, aiPending: AiPendingStyle },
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
