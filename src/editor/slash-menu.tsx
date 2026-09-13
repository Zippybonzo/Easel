"use client";

import { apiPost } from "@/lib/fetcher";
import type { DefaultReactSuggestionItem } from "@blocknote/react";

export type SlashItem = DefaultReactSuggestionItem & {
  aliases?: string[];
  group: string;
  subtext?: string;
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

function insert(editor: any, block: any) {
  const current = editor.getTextCursorPosition().block;
  const empty =
    !current.content || (Array.isArray(current.content) && current.content.length === 0);
  if (empty) editor.replaceBlocks([current], [block]);
  else editor.insertBlocks([block], current, "after");
  const target = editor.getTextCursorPosition().block;
  editor.setTextCursorPosition(target, "end");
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
    onItemClick: () => void,
    icon?: React.ReactNode,
  ) => items.push({ title, group, subtext, aliases, onItemClick, icon } as SlashItem);

  add(
    "Text",
    GROUPS.basic,
    "Just start writing with plain text.",
    ["p", "paragraph", "plain"],
    () => insert(editor, { type: "paragraph", content: [] }),
  );
  for (const level of [1, 2, 3] as const)
    add(
      `Heading ${level}`,
      GROUPS.basic,
      `${level === 1 ? "Big" : level === 2 ? "Medium" : "Small"} section heading.`,
      [`h${level}`, `heading${level}`, level === 1 ? "title" : "subtitle"],
      () => insert(editor, { type: "heading", props: { level }, content: [] }),
    );
  add(
    "Bulleted list",
    GROUPS.basic,
    "Create a simple bulleted list.",
    ["ul", "bullet", "list"],
    () => insert(editor, { type: "bulletListItem", content: [] }),
  );
  add("Numbered list", GROUPS.basic, "Create a list with numbering.", ["ol", "number"], () =>
    insert(editor, { type: "numberedListItem", content: [] }),
  );
  add("To-do list", GROUPS.basic, "Track tasks with a checklist.", ["todo", "check", "task"], () =>
    insert(editor, { type: "checkListItem", content: [] }),
  );
  add(
    "Toggle list",
    GROUPS.basic,
    "Toggles can hide and show content.",
    ["toggle", "collapse"],
    () => insert(editor, { type: "toggleListItem", content: [] }),
  );
  add("Quote", GROUPS.basic, "Capture a quote.", ["blockquote", "citation"], () =>
    insert(editor, { type: "quote", content: [] }),
  );
  add("Divider", GROUPS.basic, "Visually divide blocks.", ["hr", "line", "separator"], () =>
    insert(editor, { type: "divider" }),
  );
  add("Callout", GROUPS.basic, "Make writing stand out.", ["info", "note", "warning"], () =>
    insert(editor, { type: "callout", props: { icon: "💡", color: "gray" }, content: [] }),
  );
  add("Code", GROUPS.basic, "Capture a code snippet.", ["snippet", "pre"], () =>
    insert(editor, { type: "codeBlock", props: { language: "typescript" }, content: [] }),
  );
  add("Table", GROUPS.basic, "Add a simple table.", ["grid", "spreadsheet"], () =>
    insert(editor, {
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: [[], [], []] }, { cells: [[], [], []] }, { cells: [[], [], []] }],
      },
    }),
  );
  for (const level of [1, 2, 3] as const)
    add(
      `Toggle heading ${level}`,
      GROUPS.basic,
      "A heading that hides its content.",
      [`toggleh${level}`],
      () => insert(editor, { type: "toggleHeading", props: { level }, content: [] }),
    );
  add("Columns", GROUPS.basic, "Place blocks side by side.", ["column", "split"], () =>
    insert(editor, {
      type: "columnList",
      children: [
        { type: "column", children: [{ type: "paragraph", content: [] }] },
        { type: "column", children: [{ type: "paragraph", content: [] }] },
      ],
    }),
  );

  add("Image", GROUPS.media, "Upload or embed with a link.", ["picture", "photo", "img"], () =>
    insert(editor, { type: "image" }),
  );
  add("Video", GROUPS.media, "Upload or embed a video.", ["movie", "mp4"], () =>
    insert(editor, { type: "video" }),
  );
  add("Audio", GROUPS.media, "Upload or embed audio.", ["sound", "mp3"], () =>
    insert(editor, { type: "audio" }),
  );
  add("File", GROUPS.media, "Upload a file.", ["attachment", "upload"], () =>
    insert(editor, { type: "file" }),
  );

  add(
    "Page",
    GROUPS.database,
    "Create a sub-page inside this page.",
    ["subpage", "child"],
    async () => {
      const page = await apiPost<{ id: string }>("/api/pages", {
        parentType: "page",
        parentId: context.pageId,
      });
      insert(editor, { type: "childPage", props: { pageId: page.id, title: "Untitled" } });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    },
  );
  add("Link to page", GROUPS.database, "Link to an existing page.", ["mention", "reference"], () =>
    insert(editor, { type: "linkToPage", props: { pageId: "" } }),
  );

  const layouts = [
    ["Table", "table", "Add a database table."],
    ["Board", "board", "Add a kanban board."],
    ["Gallery", "gallery", "Add a gallery of cards."],
    ["List", "list", "Add a compact list."],
    ["Calendar", "calendar", "Add a calendar."],
    ["Timeline", "timeline", "Add a timeline."],
  ] as const;
  for (const [label, layout, subtext] of layouts)
    add(
      `${label} view`,
      GROUPS.database,
      subtext,
      [layout, layout === "board" ? "kanban" : layout],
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
  add("Kanban", GROUPS.database, "Add a board view.", ["board", "kanban"], async () => {
    const created = await apiPost<{ databaseId: string; viewId: string }>("/api/databases", {
      parentType: "page",
      parentId: context.pageId,
      title: "Untitled",
      isInline: true,
      layout: "board",
    });
    insert(editor, {
      type: "childDatabase",
      props: { databaseId: created.databaseId, viewId: created.viewId },
    });
  });
  add("Chart", GROUPS.database, "Visualise a database.", ["graph", "bar", "line"], async () => {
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
  });
  add(
    "Linked view of database",
    GROUPS.database,
    "Show an existing database here.",
    ["linked"],
    () => insert(editor, { type: "linkedDatabase", props: { databaseId: "", viewId: "" } }),
  );

  add(
    "Table of contents",
    GROUPS.advanced,
    "Show an outline of this page.",
    ["toc", "outline"],
    () => insert(editor, { type: "tableOfContents" }),
  );
  add("Breadcrumb", GROUPS.advanced, "Show the path to this page.", ["path", "parents"], () =>
    insert(editor, { type: "breadcrumb" }),
  );
  add(
    "Equation",
    GROUPS.advanced,
    "Display a mathematical equation.",
    ["math", "latex", "katex"],
    () => insert(editor, { type: "equation", props: { latex: "" } }),
  );
  add(
    "Synced block",
    GROUPS.advanced,
    "Keep content in sync across pages.",
    ["sync", "mirror"],
    () => insert(editor, { type: "syncedBlock", props: {} }),
  );
  add("Button", GROUPS.advanced, "Run actions with one click.", ["template", "action"], () =>
    insert(editor, { type: "button", props: { label: "Click me", actions: "[]" } }),
  );
  add("Page break", GROUPS.advanced, "Start a new page when printing.", ["break", "print"], () =>
    insert(editor, { type: "pageBreak" }),
  );

  add("Bookmark", GROUPS.embeds, "Save a link as a visual card.", ["link", "url", "preview"], () =>
    insert(editor, { type: "bookmark", props: { url: "" } }),
  );
  add("Embed", GROUPS.embeds, "Embed any site that allows it.", ["iframe", "site"], () =>
    insert(editor, { type: "embed", props: { url: "" } }),
  );
  for (const [name, alias] of [
    ["YouTube", "youtube"],
    ["Vimeo", "vimeo"],
    ["Figma", "figma"],
    ["CodePen", "codepen"],
    ["Google Maps", "maps"],
    ["Spotify", "spotify"],
    ["Twitter", "twitter"],
  ] as const)
    add(name, GROUPS.embeds, `Embed a ${name} link.`, [alias], () =>
      insert(editor, { type: "embed", props: { url: "" } }),
    );
  add("Form", GROUPS.embeds, "Embed one of your forms.", ["survey", "questionnaire"], () =>
    insert(editor, { type: "formEmbed", props: { token: "" } }),
  );

  add("Mention a person", GROUPS.inline, "Mention a teammate.", ["user", "@"], () =>
    editor.insertInlineContent([
      { type: "mention", props: { kind: "user", id: "", label: "", date: "", reminder: "" } },
      " ",
    ]),
  );
  add("Date", GROUPS.inline, "Insert a date or reminder.", ["today", "reminder", "time"], () =>
    editor.insertInlineContent([
      {
        type: "mention",
        props: {
          kind: "date",
          id: "",
          label: "",
          date: new Date().toISOString().slice(0, 10),
          reminder: "",
        },
      },
      " ",
    ]),
  );
  add("Inline equation", GROUPS.inline, "Insert inline maths.", ["math", "latex"], () =>
    editor.insertInlineContent([{ type: "inlineEquation", props: { latex: "x^2" } }, " "]),
  );

  const turnInto: [string, string, Record<string, unknown>][] = [
    ["Turn into text", "paragraph", {}],
    ["Turn into heading 1", "heading", { level: 1 }],
    ["Turn into heading 2", "heading", { level: 2 }],
    ["Turn into heading 3", "heading", { level: 3 }],
    ["Turn into bulleted list", "bulletListItem", {}],
    ["Turn into numbered list", "numberedListItem", {}],
    ["Turn into to-do", "checkListItem", {}],
    ["Turn into toggle", "toggleListItem", {}],
    ["Turn into quote", "quote", {}],
    ["Turn into callout", "callout", { icon: "💡", color: "gray" }],
    ["Turn into code", "codeBlock", {}],
  ];
  for (const [title, type, props] of turnInto)
    add(title, GROUPS.turnInto, `Convert this block into ${type}.`, [type], () => {
      const current = editor.getTextCursorPosition().block;
      editor.updateBlock(current, { type, props });
    });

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
    const key = `${item.group}:${item.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return (
      item.title.toLowerCase().includes(q) ||
      (item.aliases ?? []).some((a) => a.toLowerCase().includes(q))
    );
  });
}
