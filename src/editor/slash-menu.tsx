"use client";

import { apiPost } from "@/lib/fetcher";
import {
  Activity,
  Airplay,
  AppWindow,
  AtSign,
  AudioLines,
  AudioWaveform,
  BarChart3,
  Bookmark,
  Calendar,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ChevronsRight,
  ClipboardList,
  Clock,
  Code2,
  Codepen,
  Columns2,
  Columns3,
  Columns4,
  Database,
  Figma,
  FileSpreadsheet,
  FileSymlink,
  FileText,
  Film,
  Framer,
  GanttChart,
  Github,
  Globe,
  Grid3X3,
  HardDrive,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image,
  Info,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  ListCollapse,
  ListOrdered,
  ListTree,
  type LucideIcon,
  Map as MapIcon,
  MapPin,
  Minus,
  MousePointerClick,
  Music,
  Music2,
  Network,
  Newspaper,
  PanelTop,
  Paperclip,
  PenLine,
  PenTool,
  Presentation,
  Quote,
  Radical,
  RefreshCw,
  SeparatorHorizontal,
  Shapes,
  Sheet,
  Sigma,
  Smile,
  SquareKanban,
  SquareTerminal,
  Table2,
  Twitter,
  Type,
  Video,
  Workflow,
  Youtube,
} from "@/ui/icons";
import type { DefaultReactSuggestionItem } from "@blocknote/react";
import type { ReactNode } from "react";
import { type AiSlashFeatures, aiSlashItems } from "./ai/slash";
import { markFreshBlock } from "./blocks/editor-context";
import { tabsBlock } from "./blocks/tabs-block";
import { EMBED_PROVIDERS, type EmbedProvider } from "./embed-url";
import { formatLongDate, isoDay } from "./natural-date";
import { TURN_INTO } from "./turn-into";

export type SlashItem = DefaultReactSuggestionItem & {
  key: string;
  aliases?: string[];
  group: string;
  subtext?: string;
  badge?: string;
};

export const GROUPS = {
  suggested: "Suggested",
  basic: "Basic blocks",
  ai: "AI",
  media: "Media",
  database: "Database",
  advanced: "Advanced blocks",
  inline: "Inline",
  embeds: "Embeds",
  turnInto: "Turn into",
} as const;

export const slashGroupOrder = Object.values(GROUPS);

const icon = (Icon: LucideIcon) => <Icon size={16} />;

const isEmptyParagraph = (block: any) =>
  block?.type === "paragraph" && Array.isArray(block.content) && block.content.length === 0;

function placeCursorAfter(editor: any, block: any) {
  const next = editor.getNextBlock?.(block);
  if (next && isEmptyParagraph(next)) return editor.setTextCursorPosition(next, "start");
  const [paragraph] = editor.insertBlocks([{ type: "paragraph" }], block, "after");
  if (paragraph) editor.setTextCursorPosition(paragraph, "start");
}

export function insertBlock(editor: any, block: any): any {
  const current = editor.getTextCursorPosition().block;
  const empty =
    !current.content || (Array.isArray(current.content) && current.content.length === 0);
  const inserted = empty
    ? editor.replaceBlocks([current], [block]).insertedBlocks?.[0]
    : editor.insertBlocks([block], current, "after")[0];
  if (!inserted) return null;
  const content = editor.schema.blockSchema[inserted.type]?.content;
  if (inserted.type === "columnList" || inserted.type === "tabs") {
    const first = inserted.children?.[0]?.children?.[0];
    if (first) editor.setTextCursorPosition(first, "start");
  } else if (content === "inline" || content === "table") {
    editor.setTextCursorPosition(inserted, content === "table" ? "start" : "end");
  } else if (block.children?.length) {
    const child = inserted.children?.[0];
    if (child) editor.setTextCursorPosition(child, "start");
  } else placeCursorAfter(editor, inserted);
  return inserted;
}

function insertFresh(editor: any, block: Record<string, unknown>) {
  const id = crypto.randomUUID();
  markFreshBlock(id);
  return insertBlock(editor, { ...block, id });
}

function insertFile(editor: any, type: string) {
  const inserted = insertBlock(editor, { type });
  if (!inserted || !editor.filePanel?.plugins?.[0]) return;
  editor.transact((tr: any) => tr.setMeta(editor.filePanel.plugins[0], { block: inserted }));
}

export const columnsBlock = (count: number) => ({
  type: "columnList",
  children: Array.from({ length: count }, () => ({
    type: "column",
    props: { width: 1 },
    children: [{ type: "paragraph", content: [] }],
  })),
});

const EMBED_ICONS: Record<EmbedProvider, LucideIcon> = {
  google: HardDrive,
  googleDocs: FileText,
  googleSheets: Sheet,
  googleSlides: Presentation,
  googleCalendar: CalendarDays,
  maps: MapPin,
  twitter: Twitter,
  gist: Github,
  figma: Figma,
  miro: Shapes,
  loom: Airplay,
  whimsical: Workflow,
  framer: Framer,
  invision: PenTool,
  abstract: Layers,
  typeform: ClipboardList,
  tally: ListChecks,
  codepen: Codepen,
  replit: SquareTerminal,
  spotify: Music2,
  soundcloud: AudioWaveform,
  appleMusic: Music,
  youtube: Youtube,
  vimeo: Film,
  excalidraw: PenLine,
  lucidchart: Network,
  airtable: FileSpreadsheet,
  calendly: CalendarClock,
  widget: Clock,
};

const EMBED_ORDER: EmbedProvider[] = [
  "google",
  "googleDocs",
  "googleSheets",
  "googleSlides",
  "twitter",
  "gist",
  "maps",
  "googleCalendar",
  "figma",
  "miro",
  "whimsical",
  "excalidraw",
  "lucidchart",
  "framer",
  "invision",
  "abstract",
  "loom",
  "youtube",
  "vimeo",
  "typeform",
  "tally",
  "calendly",
  "airtable",
  "codepen",
  "replit",
  "spotify",
  "soundcloud",
  "appleMusic",
  "widget",
];

const SUGGESTED = ["text", "page", "todo", "heading1", "table-view", "bullet"];

export function buildSlashItems(
  editor: any,
  context: {
    pageId: string;
    teamspaceId: string | null;
    onError?: (message: string) => void;
    /** AI features this person can use here; none when absent. */
    ai?: AiSlashFeatures;
  },
): SlashItem[] {
  const items: SlashItem[] = [];
  const add = (
    key: string,
    title: string,
    group: string,
    subtext: string,
    aliases: string[],
    itemIcon: ReactNode,
    onItemClick: () => void,
    badge?: string,
  ) =>
    items.push({
      key,
      title,
      group,
      subtext,
      aliases,
      icon: itemIcon,
      onItemClick,
      badge,
    } as unknown as SlashItem);

  const failed = (what: string) => () =>
    context.onError?.(`Couldn’t create the ${what}. Check your connection and try again.`);

  const createDatabase = async (layout: string, inline: boolean) => {
    let created: { databaseId: string; viewId: string };
    try {
      created = await apiPost<{ databaseId: string; viewId: string }>("/api/databases", {
        parentType: "page",
        parentId: context.pageId,
        title: inline ? "Untitled" : "Untitled database",
        isInline: inline,
        layout,
      });
    } catch {
      return failed("database")();
    }
    if (inline)
      insertBlock(editor, {
        type: layout === "chart" ? "chart" : "childDatabase",
        props: { databaseId: created.databaseId, viewId: created.viewId },
      });
    else {
      insertBlock(editor, {
        type: "childPage",
        props: { pageId: created.databaseId, title: "Untitled database" },
      });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    }
  };

  add(
    "text",
    "Text",
    GROUPS.basic,
    "Just start writing with plain text.",
    ["p", "paragraph", "plain", "body"],
    icon(Type),
    () => insertBlock(editor, { type: "paragraph", content: [] }),
  );
  add(
    "page",
    "Page",
    GROUPS.basic,
    "Embed a sub-page inside this page.",
    ["subpage", "child", "new page", "document"],
    icon(FileText),
    async () => {
      const page = await apiPost<{ id: string }>("/api/pages", {
        parentType: "page",
        parentId: context.pageId,
      }).catch(failed("page"));
      if (!page) return;
      insertBlock(editor, { type: "childPage", props: { pageId: page.id, title: "Untitled" } });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    },
  );
  add(
    "todo",
    "To-do list",
    GROUPS.basic,
    "Track tasks with a to-do list.",
    ["todo", "check", "checkbox", "task", "checklist"],
    icon(CheckSquare),
    () => insertBlock(editor, { type: "checkListItem", content: [] }),
    "[]",
  );
  const headingIcons = [Heading1, Heading2, Heading3, Heading4];
  const headingSizes = ["Big", "Medium", "Small", "Smallest"];
  for (const level of [1, 2, 3, 4] as const)
    add(
      `heading${level}`,
      `Heading ${level}`,
      GROUPS.basic,
      `${headingSizes[level - 1]} section heading.`,
      [`h${level}`, `heading${level}`, "title", "header"],
      icon(headingIcons[level - 1]!),
      () => insertBlock(editor, { type: "heading", props: { level }, content: [] }),
      "#".repeat(level),
    );
  add(
    "table",
    "Table",
    GROUPS.basic,
    "Add a simple table to this page.",
    ["grid", "simple table", "rows", "cells"],
    icon(Table2),
    () =>
      insertBlock(editor, {
        type: "table",
        content: {
          type: "tableContent",
          headerRows: 1,
          rows: [{ cells: ["", "", ""] }, { cells: ["", "", ""] }, { cells: ["", "", ""] }],
        },
      }),
  );
  add(
    "bullet",
    "Bulleted list",
    GROUPS.basic,
    "Create a simple bulleted list.",
    ["ul", "bullet", "unordered", "list", "-"],
    icon(List),
    () => insertBlock(editor, { type: "bulletListItem", content: [] }),
    "-",
  );
  add(
    "numbered",
    "Numbered list",
    GROUPS.basic,
    "Create a list with numbering.",
    ["ol", "number", "ordered", "list", "1."],
    icon(ListOrdered),
    () => insertBlock(editor, { type: "numberedListItem", content: [] }),
    "1.",
  );
  add(
    "toggle",
    "Toggle list",
    GROUPS.basic,
    "Toggles can hide and show content inside.",
    ["toggle", "collapse", "expand", "details", "dropdown"],
    icon(ListCollapse),
    () => insertBlock(editor, { type: "toggleListItem", content: [] }),
    ">",
  );
  add(
    "quote",
    "Quote",
    GROUPS.basic,
    "Capture a quote.",
    ["blockquote", "citation", "pull quote"],
    icon(Quote),
    () => insertBlock(editor, { type: "quote", content: [] }),
    '"',
  );
  add(
    "divider",
    "Divider",
    GROUPS.basic,
    "Visually divide blocks.",
    ["hr", "line", "separator", "rule", "horizontal"],
    icon(Minus),
    () => insertBlock(editor, { type: "divider" }),
    "---",
  );
  add(
    "link-to-page",
    "Link to page",
    GROUPS.basic,
    "Link to an existing page.",
    ["reference", "page link", "link page"],
    icon(FileSymlink),
    () => insertBlock(editor, { type: "linkToPage", props: { pageId: "" } }),
  );
  add(
    "callout",
    "Callout",
    GROUPS.basic,
    "Make writing stand out.",
    ["info", "note", "warning", "tip", "aside", "alert"],
    icon(Info),
    () =>
      insertBlock(editor, { type: "callout", props: { icon: "💡", color: "gray" }, content: [] }),
  );
  const headingNames = ["large", "medium", "small", "smallest"];
  for (const level of [1, 2, 3, 4] as const)
    add(
      `toggle-heading${level}`,
      `Toggle heading ${level}`,
      GROUPS.basic,
      `Hide content inside a ${headingNames[level - 1]} heading.`,
      [`toggleh${level}`, `toggle h${level}`, `toggle heading ${level}`, "collapsible heading"],
      icon(headingIcons[level - 1]!),
      () =>
        insertBlock(editor, {
          type: "heading",
          props: { level, isToggleable: true },
          content: [],
        }),
    );

  if (context.ai)
    for (const item of aiSlashItems(editor, context.ai)) items.push(item as unknown as SlashItem);

  add(
    "image",
    "Image",
    GROUPS.media,
    "Upload or embed with a link.",
    ["picture", "photo", "img", "png", "jpg", "gif"],
    icon(Image),
    () => insertFile(editor, "image"),
  );
  add(
    "bookmark",
    "Web bookmark",
    GROUPS.media,
    "Save a link as a visual bookmark.",
    ["bookmark", "link", "url", "preview", "card"],
    icon(Bookmark),
    () => insertFresh(editor, { type: "bookmark", props: { url: "" } }),
  );
  add(
    "video",
    "Video",
    GROUPS.media,
    "Upload a video or embed one with a link.",
    ["movie", "mp4", "film", "clip"],
    icon(Video),
    () => insertFile(editor, "video"),
  );
  add(
    "audio",
    "Audio",
    GROUPS.media,
    "Upload a recording or embed one with a link.",
    ["sound", "mp3", "music", "podcast", "voice"],
    icon(AudioLines),
    () => insertFile(editor, "audio"),
  );
  add(
    "code",
    "Code",
    GROUPS.media,
    "Capture a code snippet or draw a Mermaid diagram.",
    ["snippet", "pre", "programming", "mermaid", "diagram", "flowchart"],
    icon(Code2),
    () => insertBlock(editor, { type: "codeBlock", props: { language: "text" }, content: [] }),
    "```",
  );
  add(
    "file",
    "File",
    GROUPS.media,
    "Upload or embed with a link.",
    ["attachment", "upload", "document", "download"],
    icon(Paperclip),
    () => insertFile(editor, "file"),
  );
  add(
    "pdf",
    "PDF",
    GROUPS.media,
    "Upload a PDF and read it inline.",
    ["pdf", "document", "paper", "acrobat"],
    icon(FileText),
    () => insertFile(editor, "pdf"),
  );

  const layouts = [
    ["Table view", "table", "Add a table view of a new database.", Table2, ["grid"]],
    ["Board view", "board", "Add a kanban board of a new database.", SquareKanban, ["kanban"]],
    ["Gallery view", "gallery", "Add a gallery of cards.", LayoutGrid, ["cards"]],
    ["List view", "list", "Add a minimal list of pages.", List, ["minimal"]],
    ["Calendar view", "calendar", "Add a calendar of dated pages.", Calendar, ["dates"]],
    ["Timeline view", "timeline", "Add a timeline of dated pages.", GanttChart, ["gantt"]],
    ["Chart view", "chart", "Start a new database as a chart.", BarChart3, ["graph", "bar"]],
    ["Map view", "map", "Add a map of places.", MapIcon, ["location", "places"]],
    ["Feed view", "feed", "Add a feed of pages.", Newspaper, ["posts"]],
    [
      "Dashboard view",
      "dashboard",
      "Add charts, numbers and views side by side.",
      LayoutDashboard,
      ["widgets", "charts", "kpi", "numbers"],
    ],
  ] as const;
  for (const [label, layout, subtext, LayoutIcon, extra] of layouts)
    add(
      `${layout}-view`,
      label,
      GROUPS.database,
      subtext,
      [layout, "database", "view", ...extra],
      icon(LayoutIcon),
      () => void createDatabase(layout, true),
    );
  add(
    "database-inline",
    "Database – Inline",
    GROUPS.database,
    "Add an inline database to this page.",
    ["database", "db", "inline", "table"],
    icon(Database),
    () => void createDatabase("table", true),
  );
  add(
    "database-page",
    "Database – Full page",
    GROUPS.database,
    "Add a database as a sub-page.",
    ["database", "db", "full page", "page"],
    icon(Database),
    () => void createDatabase("table", false),
  );
  add(
    "linked-view",
    "Linked view of database",
    GROUPS.database,
    "Show a view of an existing database.",
    ["linked", "database", "view", "data source"],
    icon(Link2),
    () => insertFresh(editor, { type: "linkedDatabase", props: { databaseId: "", viewId: "" } }),
  );

  add(
    "base",
    "Base",
    GROUPS.database,
    "Add a base as a sub-page: linked tables, automations, interfaces and forms.",
    ["base", "airtable", "spreadsheet", "relational", "tables", "full page"],
    icon(Grid3X3),
    async () => {
      const created = await apiPost<{ base: { id: string; name: string } }>("/api/bases", {
        parentType: "page",
        parentId: context.pageId,
        name: "Untitled base",
      }).catch(failed("base"));
      if (!created) return;
      const { base } = created;
      insertBlock(editor, { type: "childPage", props: { pageId: base.id, title: base.name } });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    },
  );
  add(
    "linked-base",
    "Linked base view",
    GROUPS.database,
    "Show a grid from a base on this page.",
    ["base", "linked", "embed", "grid", "view"],
    icon(Grid3X3),
    () =>
      insertFresh(editor, { type: "linkedBase", props: { baseId: "", tableId: "", viewId: "" } }),
  );

  add(
    "chart",
    "Chart",
    GROUPS.database,
    "Chart the data in an existing database.",
    ["chart", "graph", "bar", "line", "donut", "pie", "number", "kpi", "metric", "visualise"],
    icon(BarChart3),
    () => insertFresh(editor, { type: "chart", props: { databaseId: "", viewId: "" } }),
  );

  add(
    "toc",
    "Table of contents",
    GROUPS.advanced,
    "Show an outline of the content on this page.",
    ["toc", "outline", "headings", "contents"],
    icon(ListTree),
    () => insertBlock(editor, { type: "tableOfContents" }),
  );
  add(
    "equation",
    "Block equation",
    GROUPS.advanced,
    "Display a standalone math equation.",
    ["math", "latex", "katex", "formula", "tex", "equation"],
    icon(Sigma),
    () => insertFresh(editor, { type: "equation", props: { latex: "" } }),
    "$$",
  );
  add(
    "whiteboard",
    "Whiteboard",
    GROUPS.advanced,
    "Sketch and diagram together on a shared canvas.",
    ["whiteboard", "draw", "drawing", "sketch", "canvas", "excalidraw", "freehand"],
    icon(PenTool),
    () => insertBlock(editor, { type: "whiteboard" }),
  );
  add(
    "grafana",
    "Grafana chart",
    GROUPS.advanced,
    "Chart Prometheus metrics through the workspace's Grafana.",
    [
      "grafana",
      "prometheus",
      "promql",
      "metrics",
      "monitoring",
      "graph",
      "dashboard",
      "observability",
    ],
    icon(Activity),
    () => insertFresh(editor, { type: "grafana" }),
  );
  add(
    "button",
    "Button",
    GROUPS.advanced,
    "Run actions with one click.",
    ["action", "automation", "template", "trigger"],
    icon(MousePointerClick),
    () => insertFresh(editor, { type: "button", props: { label: "New button", actions: "[]" } }),
  );
  add(
    "breadcrumb",
    "Breadcrumb",
    GROUPS.advanced,
    "Show where this page sits in the workspace.",
    ["path", "parents", "navigation", "location"],
    icon(ChevronsRight),
    () => insertBlock(editor, { type: "breadcrumb" }),
  );
  add(
    "synced",
    "Synced block",
    GROUPS.advanced,
    "Sync content across multiple pages.",
    ["sync", "mirror", "transclusion", "reuse"],
    icon(RefreshCw),
    () =>
      insertBlock(editor, {
        id: crypto.randomUUID(),
        type: "syncedBlock",
        props: {},
        children: [{ id: crypto.randomUUID(), type: "paragraph", content: [] }],
      }),
  );
  add(
    "tabs",
    "Tabs",
    GROUPS.advanced,
    "Switch between sections of content.",
    ["tabs", "tabbed", "tab group", "tab", "sections"],
    icon(PanelTop),
    () => insertBlock(editor, tabsBlock()),
  );
  const columnIcons = [Columns2, Columns3, Columns4, Columns4];
  for (const count of [2, 3, 4, 5])
    add(
      `columns-${count}`,
      `${count} columns`,
      GROUPS.advanced,
      `Create ${count} columns of blocks side by side.`,
      ["columns", "column", "layout", "side by side", "split", `${count} col`, `${count}col`],
      icon(columnIcons[count - 2]!),
      () => insertBlock(editor, columnsBlock(count)),
    );
  add(
    "page-break",
    "Page break",
    GROUPS.advanced,
    "Start a new page when printing.",
    ["break", "print", "pagebreak"],
    icon(SeparatorHorizontal),
    () => insertBlock(editor, { type: "pageBreak" }),
  );

  add(
    "mention-person",
    "Mention a person",
    GROUPS.inline,
    "Ping someone so they get a notification.",
    ["user", "people", "member", "@", "mention"],
    icon(AtSign),
    () => editor.openSuggestionMenu("@"),
    "@",
  );
  add(
    "mention-page",
    "Mention a page",
    GROUPS.inline,
    "Link to a page inline in your text.",
    ["page", "link", "reference", "mention", "[["],
    icon(FileSymlink),
    () => editor.openSuggestionMenu("[["),
    "[[",
  );
  add(
    "date",
    "Date or reminder",
    GROUPS.inline,
    "Insert a date, or set a reminder.",
    ["today", "now", "reminder", "time", "due", "deadline"],
    icon(CalendarDays),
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
    "inline-equation",
    "Inline equation",
    GROUPS.inline,
    "Insert mathematical symbols in text.",
    ["math", "latex", "inline math", "formula", "tex"],
    icon(Radical),
    () => editor.insertInlineContent([{ type: "inlineEquation", props: { latex: "x^2" } }, " "]),
  );
  add(
    "emoji",
    "Emoji",
    GROUPS.inline,
    "Search for an emoji to place in your text.",
    ["emoji", "emoticon", "smiley", "reaction", ":"],
    icon(Smile),
    () => editor.openSuggestionMenu(":", { ignoreQueryLength: true }),
    ":",
  );

  add(
    "embed",
    "Embed",
    GROUPS.embeds,
    "Embed any website that allows it.",
    ["iframe", "website", "site", "url", "link", "widget"],
    icon(Globe),
    () => insertFresh(editor, { type: "embed", props: { url: "", provider: "" } }),
  );
  for (const provider of EMBED_ORDER) {
    const spec = EMBED_PROVIDERS[provider];
    add(
      `embed-${provider}`,
      provider === "twitter" ? "X (Tweet)" : spec.name,
      GROUPS.embeds,
      spec.hint,
      [provider, ...spec.keywords, "embed"],
      icon(EMBED_ICONS[provider]),
      () => insertFresh(editor, { type: "embed", props: { url: "", provider } }),
    );
  }
  add(
    "form",
    "Form",
    GROUPS.embeds,
    "Embed one of your forms.",
    ["survey", "questionnaire", "responses"],
    icon(ClipboardList),
    () => insertBlock(editor, { type: "formEmbed", props: { token: "" } }),
  );
  add(
    "page-embed",
    "Embed a page",
    GROUPS.embeds,
    "Show a preview of another page's content.",
    ["embed", "page", "preview", "transclude"],
    icon(AppWindow),
    () => insertBlock(editor, { type: "pageEmbed", props: { pageId: "" } }),
  );

  for (const [label, type, props, TurnIcon] of TURN_INTO)
    add(
      `turn-${label}`,
      `Turn into ${label.toLowerCase()}`,
      GROUPS.turnInto,
      `Convert this block into ${label.toLowerCase()}.`,
      ["turn", "convert", type, label.toLowerCase()],
      icon(TurnIcon),
      () => {
        const current = editor.getTextCursorPosition().block;
        editor.updateBlock(current, { type, props });
      },
    );

  return [
    ...SUGGESTED.map((key) => items.find((item) => item.key === key))
      .filter((item): item is SlashItem => !!item)
      .map((item) => ({ ...item, group: GROUPS.suggested })),
    ...items,
  ];
}

function score(item: SlashItem, query: string): number {
  const title = item.title.toLowerCase();
  if (title === query) return 100;
  if (title.startsWith(query)) return 80;
  const aliases = (item.aliases ?? []).map((a) => a.toLowerCase());
  if (aliases.some((alias) => alias === query)) return 70;
  if (title.split(/[\s–()-]+/).some((word) => word.startsWith(query))) return 60;
  if (aliases.some((alias) => alias.startsWith(query))) return 40;
  if (title.includes(query)) return 30;
  if (aliases.some((alias) => alias.includes(query))) return 20;
  return 0;
}

export function filterSlashItems(items: SlashItem[], query: string): SlashItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.filter((item) => item.group !== GROUPS.turnInto);
  const scored = items
    .filter((item) => item.group !== GROUPS.suggested)
    .map((item, index) => ({ item, index, score: score(item, q) }))
    .filter((entry) => entry.score > 0);
  const best = new Map<string, number>();
  for (const entry of scored)
    best.set(entry.item.group, Math.max(best.get(entry.item.group) ?? 0, entry.score));
  const order = slashGroupOrder as readonly string[];
  return scored
    .sort((a, b) => {
      if (a.item.group !== b.item.group) {
        const diff = best.get(b.item.group)! - best.get(a.item.group)!;
        return diff || order.indexOf(a.item.group) - order.indexOf(b.item.group);
      }
      return b.score - a.score || a.index - b.index;
    })
    .map((entry) => entry.item);
}
