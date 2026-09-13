"use client";

import type { PropertyDTO } from "@/database/types";
import { propertyIcons } from "@/database/ui/layout-meta";
import type { SlashItem } from "@/editor/slash-menu";
import { Icon } from "@/ui/icon";
import {
  AlignLeft,
  CircleHelp,
  Heading1,
  Heading2,
  Heading3,
  Image,
  List,
  ListOrdered,
  SplitSquareVertical,
  Type,
} from "lucide-react";
import { newQuestionBlock, prefersLongAnswer } from "./question-block";
import { ensureOpeningSection, newSectionBlock } from "./section-block";

const ICON_SIZE = 17;
const STROKE = 1.6;

export const QUESTION_PROPERTY_TYPES = [
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "files",
  "checkbox",
  "url",
  "email",
  "phone",
];

function insert(editor: any, block: any) {
  const current = editor.getTextCursorPosition().block;
  const empty =
    !current.content || (Array.isArray(current.content) && current.content.length === 0);
  if (empty) editor.replaceBlocks([current], [block]);
  else editor.insertBlocks([block], current, "after");
  const target = editor.getTextCursorPosition().block;
  editor.setTextCursorPosition(target, "end");
}

export function buildFormSlashItems(
  editor: any,
  context: {
    properties: PropertyDTO[];
    onCreateQuestion: (long?: boolean) => Promise<string | null>;
    sectionCount: number;
  },
): SlashItem[] {
  const items: SlashItem[] = [];
  const add = (
    title: string,
    group: string,
    subtext: string,
    aliases: string[],
    icon: React.ReactNode,
    onItemClick: () => void,
    badge?: string,
  ) =>
    items.push({
      title,
      group,
      subtext,
      aliases,
      icon,
      onItemClick,
      badge,
    } as unknown as SlashItem);

  add(
    "Question",
    "Questions",
    "Ask for a short answer on one line.",
    ["ask", "field", "input", "property", "short"],
    <CircleHelp size={ICON_SIZE} strokeWidth={STROKE} />,
    async () => {
      const propertyId = await context.onCreateQuestion();
      if (!propertyId) return;
      insert(editor, newQuestionBlock(propertyId));
    },
  );

  add(
    "Long answer",
    "Questions",
    "Ask for a paragraph, in a box that grows as they type.",
    ["paragraph", "textarea", "multiline", "essay", "comment"],
    <AlignLeft size={ICON_SIZE} strokeWidth={STROKE} />,
    async () => {
      const propertyId = await context.onCreateQuestion(true);
      if (!propertyId) return;
      insert(editor, newQuestionBlock(propertyId, true));
    },
  );

  for (const property of context.properties.filter((p) => QUESTION_PROPERTY_TYPES.includes(p.type)))
    add(
      property.name,
      "Ask about",
      `Ask for the ${property.name} property.`,
      [property.name, property.type],
      <Icon name={propertyIcons[property.type] ?? "Square"} size={ICON_SIZE} />,
      () => insert(editor, newQuestionBlock(property.id, prefersLongAnswer(property))),
    );

  add(
    "Section",
    "Questions",
    "Break the form into steps you can route between.",
    ["page", "step", "break", "branch", "logic", "route"],
    <SplitSquareVertical size={ICON_SIZE} strokeWidth={STROKE} />,
    () => {
      ensureOpeningSection(editor);
      insert(editor, newSectionBlock(`Section ${context.sectionCount + 1}`));
    },
  );

  add(
    "Text",
    "Basic blocks",
    "Just start writing with plain text.",
    ["p", "paragraph", "plain"],
    <Type size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "paragraph", content: [] }),
  );

  const headingIcons = [Heading1, Heading2, Heading3];
  for (const level of [1, 2, 3] as const) {
    const HeadingIcon = headingIcons[level - 1]!;
    add(
      `Heading ${level}`,
      "Basic blocks",
      `${level === 1 ? "Big" : level === 2 ? "Medium" : "Small"} section heading.`,
      [`h${level}`, `heading${level}`],
      <HeadingIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      () => insert(editor, { type: "heading", props: { level }, content: [] }),
      "#".repeat(level),
    );
  }

  add(
    "Bulleted list",
    "Basic blocks",
    "Create a simple bulleted list.",
    ["ul", "bullet", "list"],
    <List size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "bulletListItem", content: [] }),
    "-",
  );
  add(
    "Numbered list",
    "Basic blocks",
    "Create a list with numbering.",
    ["ol", "number"],
    <ListOrdered size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "numberedListItem", content: [] }),
    "1.",
  );
  add(
    "Image",
    "Basic blocks",
    "Upload or embed with a link.",
    ["picture", "photo", "img"],
    <Image size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "image" }),
  );

  return items;
}
