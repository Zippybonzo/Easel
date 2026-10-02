"use client";

import { apiPost } from "@/lib/fetcher";
import {
  AtSign,
  AudioLines,
  BarChart3,
  Bookmark,
  Calendar,
  CalendarDays,
  CheckSquare,
  ChevronsRight,
  ClipboardList,
  Code2,
  Codepen,
  Columns3,
  Database,
  Figma,
  FileText,
  GanttChart,
  Globe,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image,
  Info,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  List,
  ListCollapse,
  ListOrdered,
  ListTree,
  Map as MapIcon,
  MapPin,
  Minus,
  MousePointerClick,
  Music2,
  Newspaper,
  Paperclip,
  Quote,
  RefreshCw,
  SeparatorHorizontal,
  Sigma,
  SquareKanban,
  Table2,
  Twitter,
  Type,
  Video,
  Youtube,
} from "@/ui/icons";
import type { LucideIcon } from "@/ui/icons";
import type { DefaultReactSuggestionItem } from "@blocknote/react";
import type { ReactNode } from "react";
import { markFreshBlock } from "./blocks/editor-context";
import { EMBED_PROVIDERS, type EmbedProvider } from "./embed-url";
import { formatLongDate, isoDay } from "./natural-date";

export type SlashItem = DefaultReactSuggestionItem & {
  aliases?: string[];
  group: string;
  subtext?: string;
  badge?: string;
};

const GROUPS = {
  suggested: "Suggested",
  basic: "Basic blocks",
  media: "Media",
  database: "Database",
  advanced: "Advanced blocks",
  inline: "Inline",
  embeds: "Embeds",
  turnInto: "Turn into",
} as const;

export const slashGroupOrder = Object.values(GROUPS);

const ICON_SIZE = 17;
const STROKE = 1.6;

function insert(editor: any, block: any) {
  const current = editor.getTextCursorPosition().block;
  const empty =
    !current.content || (Array.isArray(current.content) && current.content.length === 0);
  if (empty) editor.replaceBlocks([current], [block]);
  else editor.insertBlocks([block], current, "after");
  const target = editor.getTextCursorPosition().block;
  editor.setTextCursorPosition(target, "end");
}

function insertFresh(editor: any, block: Record<string, unknown>) {
  const id = crypto.randomUUID();
  markFreshBlock(id);
  insert(editor, { ...block, id });
}

export function buildSlashItems(
  editor: any,
  context: { pageId: string; teamspaceId: string | null },
): SlashItem[] {
  const items: SlashItem[] = [];
  const add = (
    title: string,
    group: string,
    subtext: string,
    aliases: string[],
    icon: ReactNode,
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
    "Text",
    GROUPS.basic,
    "Just start writing with plain text.",
    ["p", "paragraph", "plain"],
    <Type size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "paragraph", content: [] }),
  );
  const headingIcons = [Heading1, Heading2, Heading3, Heading4];
  const headingSizes = ["Big", "Medium", "Small", "Smallest"];
  for (const level of [1, 2, 3, 4] as const) {
    const HeadingIcon = headingIcons[level - 1]!;
    add(
      `Heading ${level}`,
      GROUPS.basic,
      `${headingSizes[level - 1]} section heading.`,
      [`h${level}`, `heading${level}`, level === 1 ? "title" : "subtitle"],
      <HeadingIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      () => insert(editor, { type: "heading", props: { level }, content: [] }),
      "#".repeat(level),
    );
  }
  add(
    "Bulleted list",
    GROUPS.basic,
    "Create a simple bulleted list.",
    ["ul", "bullet", "list"],
    <List size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "bulletListItem", content: [] }),
    "-",
  );
  add(
    "Numbered list",
    GROUPS.basic,
    "Create a list with numbering.",
    ["ol", "number"],
    <ListOrdered size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "numberedListItem", content: [] }),
    "1.",
  );
  add(
    "To-do list",
    GROUPS.basic,
    "Track tasks with a checklist.",
    ["todo", "check", "task"],
    <CheckSquare size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "checkListItem", content: [] }),
    "[]",
  );
  add(
    "Toggle list",
    GROUPS.basic,
    "Toggles can hide and show content.",
    ["toggle", "collapse"],
    <ListCollapse size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "toggleListItem", content: [] }),
    ">",
  );
  add(
    "Quote",
    GROUPS.basic,
    "Capture a quote.",
    ["blockquote", "citation"],
    <Quote size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "quote", content: [] }),
    '"',
  );
  add(
    "Divider",
    GROUPS.basic,
    "Visually divide blocks.",
    ["hr", "line", "separator"],
    <Minus size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "divider" }),
    "---",
  );
  add(
    "Callout",
    GROUPS.basic,
    "Make writing stand out.",
    ["info", "note", "warning"],
    <Info size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "callout", props: { icon: "💡", color: "gray" }, content: [] }),
  );
  add(
    "Code",
    GROUPS.basic,
    "Capture a code snippet.",
    ["snippet", "pre"],
    <Code2 size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "codeBlock", props: { language: "typescript" }, content: [] }),
    "```",
  );
  add(
    "Table",
    GROUPS.basic,
    "Add a simple table.",
    ["grid", "spreadsheet"],
    <Table2 size={ICON_SIZE} strokeWidth={STROKE} />,
    () =>
      insert(editor, {
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [[], [], []] }, { cells: [[], [], []] }, { cells: [[], [], []] }],
        },
      }),
  );
  for (const level of [1, 2, 3] as const) {
    const HeadingIcon = headingIcons[level - 1]!;
    add(
      `Toggle heading ${level}`,
      GROUPS.basic,
      "A heading that hides its content.",
      [`toggleh${level}`, `toggle heading ${level}`],
      <HeadingIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      () => insert(editor, { type: "heading", props: { level, isToggleable: true }, content: [] }),
    );
  }
  add(
    "Columns",
    GROUPS.basic,
    "Place blocks side by side.",
    ["column", "split"],
    <Columns3 size={ICON_SIZE} strokeWidth={STROKE} />,
    () =>
      insert(editor, {
        type: "columnList",
        children: [
          { type: "column", children: [{ type: "paragraph", content: [] }] },
          { type: "column", children: [{ type: "paragraph", content: [] }] },
        ],
      }),
  );

  add(
    "Image",
    GROUPS.media,
    "Upload or embed with a link.",
    ["picture", "photo", "img"],
    <Image size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "image" }),
  );
  add(
    "Video",
    GROUPS.media,
    "Upload or embed a video.",
    ["movie", "mp4"],
    <Video size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "video" }),
  );
  add(
    "Audio",
    GROUPS.media,
    "Upload or embed audio.",
    ["sound", "mp3"],
    <AudioLines size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "audio" }),
  );
  add(
    "File",
    GROUPS.media,
    "Upload a file.",
    ["attachment", "upload"],
    <Paperclip size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "file" }),
  );

  add(
    "Page",
    GROUPS.database,
    "Create a sub-page inside this page.",
    ["subpage", "child"],
    <FileText size={ICON_SIZE} strokeWidth={STROKE} />,
    async () => {
      const page = await apiPost<{ id: string }>("/api/pages", {
        parentType: "page",
        parentId: context.pageId,
      });
      insert(editor, { type: "childPage", props: { pageId: page.id, title: "Untitled" } });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    },
  );
  add(
    "Link to page",
    GROUPS.database,
    "Link to an existing page.",
    ["mention", "reference"],
    <Link2 size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "linkToPage", props: { pageId: "" } }),
  );
  add(
    "Embed a page",
    GROUPS.embeds,
    "Show another page's content here.",
    ["embed", "inline", "page"],
    <FileText size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "pageEmbed", props: { pageId: "" } }),
  );

  const layouts = [
    ["Table", "table", "Add a database table.", Table2],
    ["Board", "board", "Add a kanban board.", SquareKanban],
    ["Gallery", "gallery", "Add a gallery of cards.", LayoutGrid],
    ["List", "list", "Add a compact list.", List],
    ["Calendar", "calendar", "Add a calendar.", Calendar],
    ["Timeline", "timeline", "Add a timeline.", GanttChart],
    ["Map", "map", "Add a map of places.", MapIcon],
    ["Feed", "feed", "Add a feed of pages.", Newspaper],
    ["Dashboard", "dashboard", "Add charts, numbers and views side by side.", LayoutDashboard],
  ] as const;
  for (const [label, layout, subtext, LayoutIcon] of layouts)
    add(
      `${label} view`,
      GROUPS.database,
      subtext,
      [layout, layout === "board" ? "kanban" : layout],
      <LayoutIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      async () => {
        const created = await apiPost<{ databaseId: string; viewId: string }>("/api/databases", {
          parentType: "page",
          parentId: context.pageId,
          title: "Untitled",
          isInline: true,
          layout,
        });
        insert(editor, {
          type: "childDatabase",
          props: { databaseId: created.databaseId, viewId: created.viewId },
        });
      },
    );
  add(
    "Chart",
    GROUPS.database,
    "Visualise a database.",
    ["graph", "bar", "line"],
    <BarChart3 size={ICON_SIZE} strokeWidth={STROKE} />,
    async () => {
      const created = await apiPost<{ databaseId: string; viewId: string }>("/api/databases", {
        parentType: "page",
        parentId: context.pageId,
        title: "Untitled",
        isInline: true,
        layout: "chart",
      });
      insert(editor, {
        type: "chart",
        props: { databaseId: created.databaseId, viewId: created.viewId },
      });
    },
  );
  add(
    "Linked view of database",
    GROUPS.database,
    "Show an existing database here.",
    ["linked"],
    <Database size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insertFresh(editor, { type: "linkedDatabase", props: { databaseId: "", viewId: "" } }),
  );

  add(
    "Table of contents",
    GROUPS.advanced,
    "Show an outline of this page.",
    ["toc", "outline"],
    <ListTree size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "tableOfContents" }),
  );
  add(
    "Breadcrumb",
    GROUPS.advanced,
    "Show the path to this page.",
    ["path", "parents"],
    <ChevronsRight size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "breadcrumb" }),
  );
  add(
    "Equation",
    GROUPS.advanced,
    "Display a mathematical equation.",
    ["math", "latex", "katex"],
    <Sigma size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "equation", props: { latex: "" } }),
  );
  add(
    "Synced block",
    GROUPS.advanced,
    "Keep content in sync across pages.",
    ["sync", "mirror"],
    <RefreshCw size={ICON_SIZE} strokeWidth={STROKE} />,
    () => {
      const id = crypto.randomUUID();
      const childId = crypto.randomUUID();
      insert(editor, {
        id,
        type: "syncedBlock",
        props: {},
        children: [{ id: childId, type: "paragraph", content: [] }],
      });
      editor.setTextCursorPosition(childId, "start");
    },
  );
  add(
    "Button",
    GROUPS.advanced,
    "Run actions with one click.",
    ["template", "action"],
    <MousePointerClick size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insertFresh(editor, { type: "button", props: { label: "New button", actions: "[]" } }),
  );
  add(
    "Page break",
    GROUPS.advanced,
    "Start a new page when printing.",
    ["break", "print"],
    <SeparatorHorizontal size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "pageBreak" }),
  );

  add(
    "Bookmark",
    GROUPS.embeds,
    "Save a link as a visual card.",
    ["link", "url", "preview"],
    <Bookmark size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "bookmark", props: { url: "" } }),
  );
  add(
    "Embed",
    GROUPS.embeds,
    "Embed any site that allows it.",
    ["iframe", "site"],
    <Globe size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "embed", props: { url: "", provider: "" } }),
  );
  const embeds: [EmbedProvider, string, LucideIcon][] = [
    ["youtube", "video", Youtube],
    ["vimeo", "video", Video],
    ["loom", "recording", Video],
    ["figma", "design", Figma],
    ["codepen", "code", Codepen],
    ["maps", "google maps", MapPin],
    ["spotify", "music", Music2],
    ["twitter", "tweet x", Twitter],
  ];
  for (const [provider, alias, EmbedIcon] of embeds) {
    const name = EMBED_PROVIDERS[provider].name;
    add(
      name,
      GROUPS.embeds,
      `Embed a ${name} link.`,
      [provider, ...alias.split(" ")],
      <EmbedIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      () => insert(editor, { type: "embed", props: { url: "", provider } }),
    );
  }
  add(
    "Form",
    GROUPS.embeds,
    "Embed one of your forms.",
    ["survey", "questionnaire"],
    <ClipboardList size={ICON_SIZE} strokeWidth={STROKE} />,
    () => insert(editor, { type: "formEmbed", props: { token: "" } }),
  );

  add(
    "Mention a person",
    GROUPS.inline,
    "Mention a teammate.",
    ["user", "@"],
    <AtSign size={ICON_SIZE} strokeWidth={STROKE} />,
    () => editor.openSuggestionMenu("@"),
  );
  add(
    "Date",
    GROUPS.inline,
    "Insert a date or reminder.",
    ["today", "reminder", "time"],
    <CalendarDays size={ICON_SIZE} strokeWidth={STROKE} />,
    () =>
      editor.insertInlineContent([
        {
          type: "mention",
          props: {
            kind: "date",
            id: "",
            label: formatLongDate(new Date()),
            date: isoDay(new Date()),
            reminder: "",
            remindUser: "",
            url: "",
          },
        },
        " ",
      ]),
  );
  add(
    "Inline equation",
    GROUPS.inline,
    "Insert inline maths.",
    ["math", "latex"],
    <Sigma size={ICON_SIZE} strokeWidth={STROKE} />,
    () => editor.insertInlineContent([{ type: "inlineEquation", props: { latex: "x^2" } }, " "]),
  );

  const turnInto: [string, string, Record<string, unknown>, LucideIcon][] = [
    ["Turn into text", "paragraph", {}, Type],
    ["Turn into heading 1", "heading", { level: 1 }, Heading1],
    ["Turn into heading 2", "heading", { level: 2 }, Heading2],
    ["Turn into heading 3", "heading", { level: 3 }, Heading3],
    ["Turn into heading 4", "heading", { level: 4 }, Heading4],
    ["Turn into bulleted list", "bulletListItem", {}, List],
    ["Turn into numbered list", "numberedListItem", {}, ListOrdered],
    ["Turn into to-do", "checkListItem", {}, CheckSquare],
    ["Turn into toggle", "toggleListItem", {}, ListCollapse],
    ["Turn into quote", "quote", {}, Quote],
    ["Turn into callout", "callout", { icon: "💡", color: "gray" }, Info],
    ["Turn into code", "codeBlock", {}, Code2],
  ];
  for (const [title, type, props, TurnIcon] of turnInto)
    add(
      title,
      GROUPS.turnInto,
      `Convert this block into ${type}.`,
      [type],
      <TurnIcon size={ICON_SIZE} strokeWidth={STROKE} />,
      () => {
        const current = editor.getTextCursorPosition().block;
        editor.updateBlock(current, { type, props });
      },
    );

  const suggested = ["Text", "Heading 1", "To-do list", "Page", "Table view", "Bulleted list"];
  return [
    ...items
      .filter((i) => suggested.includes(i.title))
      .map((i) => ({ ...i, group: GROUPS.suggested })),
    ...items,
  ];
}

export function filterSlashItems(items: SlashItem[], query: string): SlashItem[] {
  if (!query.trim()) return items.filter((i) => i.group !== GROUPS.turnInto);
  const q = query.toLowerCase();
  const seen = new Set<string>();
  return items.filter((item) => {
    if (item.group === GROUPS.suggested) return false;
    const key = `${item.group}:${item.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return (
      item.title.toLowerCase().includes(q) ||
      (item.aliases ?? []).some((a) => a.toLowerCase().includes(q))
    );
  });
}
