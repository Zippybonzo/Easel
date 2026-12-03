"use client";

import { Callout, Divider } from "@/editor/blocks";
import { CheckListItem } from "@/editor/blocks/check-list";
import { type MentionItem, MentionMenu, SlashMenu } from "@/editor/suggestion-menu";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { blocksPlainText } from "@/lib/mail/html";
import type { ContactDTO } from "@/lib/mail/types";
import { uploadFile } from "@/lib/upload";
import { useTheme } from "@/ui/app/providers";
import {
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  List,
  ListOrdered,
  MessageSquare,
  Minus,
  PenLine,
  Quote,
  Scissors,
  SquareCheck,
  Table2,
  Type,
} from "@/ui/icons";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import { useCreateBlockNote } from "@blocknote/react";
import { SuggestionMenuController } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import { useEffect, useMemo, useRef } from "react";
import { blockAt, countImages, insertImages } from "./insert-images";

/**
 * The block editor behind the compose window: the same BlockNote and the same page theme as a
 * page, without the page's machinery (no Yjs, no comments, no drag handles). Only blocks that
 * survive the trip into someone's inbox are here; `blocksToEmail` (src/lib/mail/html.ts) knows
 * how to write each one.
 */
export const mailSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    quote: defaultBlockSpecs.quote,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: CheckListItem(),
    codeBlock: defaultBlockSpecs.codeBlock,
    table: defaultBlockSpecs.table,
    image: defaultBlockSpecs.image,
    divider: Divider(),
    callout: Callout(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs },
  styleSpecs: { ...defaultStyleSpecs },
});

export type MailEditorHandle = {
  /** Replaces the current empty line, or goes after the current block. */
  insert: (blocks: unknown[]) => void;
  focus: (where?: "start" | "end") => void;
  blocks: () => unknown[];
  /** Replaces the old signature at the foot of the body with the new one, if it is still there. */
  swapSignature: (previous: unknown[] | null, next: unknown[] | null) => void;
  /**
   * Rewrites the selected blocks (or, with nothing selected, the whole body) through `run`,
   * which gets and returns Markdown. One editor transaction, so ⌘Z puts it back.
   */
  transform: (run: (markdown: string) => Promise<string>) => Promise<"selection" | "all" | null>;
  /**
   * Puts images in the body and uploads them: at the block under `at` (a drop's pointer), or
   * after the cursor. One that fails to upload is taken out again and reported.
   */
  insertImages: (files: File[], at?: { x: number; y: number }) => void;
  /** Images in the body, uploaded or on their way. */
  imageCount: () => number;
  /** Images still uploading. Sending waits for them, or they'd go out blank. */
  uploading: () => number;
};

type Item = {
  key: string;
  title: string;
  group: string;
  subtext: string;
  aliases?: string[];
  icon: React.ReactNode;
  onItemClick: () => void;
};

const BLOCKS = "Basic blocks";

/** The same blocks, minus the ids the editor mints, so a snippet can be dropped in twice. */
export function stripIds(blocks: unknown[]): any[] {
  return blocks.map((b: any) => {
    const { id: _id, ...rest } = b ?? {};
    const content = rest.content;
    if (content?.type === "tableContent")
      return { ...rest, children: stripIds(rest.children ?? []) };
    return { ...rest, children: stripIds(rest.children ?? []) };
  });
}

const isEmptyLine = (block: any) =>
  !block.content || (Array.isArray(block.content) && block.content.length === 0);

function insertBlocks(editor: any, blocks: any[]) {
  if (!blocks.length) return;
  const current = editor.getTextCursorPosition().block;
  const inserted =
    isEmptyLine(current) && current.type === "paragraph"
      ? editor.replaceBlocks([current], blocks).insertedBlocks
      : editor.insertBlocks(blocks, current, "after");
  const last = inserted?.[inserted.length - 1];
  if (!last) return;
  const hasInline = editor.schema.blockSchema[last.type]?.content === "inline";
  if (hasInline) editor.setTextCursorPosition(last, "end");
  else {
    const [next] = editor.insertBlocks([{ type: "paragraph" }], last, "after");
    if (next) editor.setTextCursorPosition(next, "start");
  }
}

const sigText = (blocks: unknown[] | null | undefined) =>
  blocksPlainText(blocks ?? [])
    .replace(/\s+/g, " ")
    .trim();

function swapSignature(editor: any, previous: unknown[] | null, next: unknown[] | null) {
  const doc: any[] = editor.document;
  // A trailing empty line is the editor's own.
  const top = doc.slice();
  while (top.length && blocksPlainText([top[top.length - 1]]) === "" && top.length > 1) top.pop();
  if (previous?.length) {
    const want = sigText(previous);
    for (let k = Math.min(previous.length + 1, top.length); k >= 1; k--) {
      const tail = top.slice(top.length - k);
      if (sigText(tail) === want) {
        editor.removeBlocks(tail);
        break;
      }
    }
  }
  if (next?.length) {
    const last = editor.document[editor.document.length - 1];
    editor.insertBlocks(stripIds(next), last, "after");
  }
}

export function MailEditor({
  initialBlocks,
  onChange,
  snippets = [],
  signature,
  autoFocus,
  onSubmit,
  editorRef,
  className,
  onMentionPerson,
  onUploadError,
}: {
  initialBlocks?: unknown[];
  onChange?: (blocks: unknown[]) => void;
  snippets?: { id: string; name: string; blocks: unknown[] }[];
  signature?: unknown[] | null;
  autoFocus?: boolean;
  /** ⌘/Ctrl+Enter inside the body. */
  onSubmit?: () => void;
  editorRef?: React.MutableRefObject<MailEditorHandle | null>;
  className?: string;
  /** Someone @-mentioned in the body: the compose window copies them in. */
  onMentionPerson?: (person: { address: string; name: string | null }) => void;
  /** An image put in the body couldn't be uploaded, and has been taken out again. */
  onUploadError?: (message: string) => void;
}) {
  const { theme } = useTheme();
  const editor = useCreateBlockNote(
    {
      schema: mailSchema,
      initialContent: initialBlocks?.length ? (stripIds(initialBlocks) as any) : undefined,
      uploadFile: async (file: File) => `/api/files/${await uploadFile(file)}`,
      trailingBlock: true,
      dictionary: {
        ...en,
        placeholders: {
          ...en.placeholders,
          default: "Write something, or press ‘/’ for blocks",
          emptyDocument: "Write something, or press ‘/’ for blocks",
        },
      },
    },
    [],
  );

  const mentionRef = useRef(onMentionPerson);
  mentionRef.current = onMentionPerson;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;
  const uploadErrorRef = useRef(onUploadError);
  uploadErrorRef.current = onUploadError;
  const uploading = useRef(0);

  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = {
      insert: (blocks) => insertBlocks(editor, stripIds(blocks)),
      focus: (where = "end") => {
        const doc = editor.document;
        const target = where === "start" ? doc[0] : doc[doc.length - 1];
        if (target) editor.setTextCursorPosition(target, where);
        editor.focus();
      },
      blocks: () => editor.document,
      swapSignature: (previous, next) => swapSignature(editor, previous, next),
      insertImages: (files, at) => {
        void insertImages(editor, files, {
          anchor: at ? blockAt(editor, at) : null,
          onError: (message) => uploadErrorRef.current?.(message),
          track: (delta) => {
            uploading.current += delta;
          },
        });
      },
      imageCount: () => countImages(editor.document as any[]),
      uploading: () => uploading.current,
      transform: async (run) => {
        const picked = (editor.getSelection()?.blocks ?? []) as any[];
        const hasText = picked.some((b) => blocksPlainText([b]).trim());
        const target = hasText ? picked : (editor.document as any[]);
        const markdown = await editor.blocksToMarkdownLossy(target as any);
        if (!markdown.trim() && hasText) return null;
        const next = await run(markdown);
        const blocks = await editor.tryParseMarkdownToBlocks(next);
        if (!blocks.length) return null;
        editor.replaceBlocks(target as any, blocks as any);
        return hasText ? "selection" : "all";
      },
    };
    return () => {
      editorRef.current = null;
    };
  }, [editor, editorRef]);

  useEffect(() => {
    if (autoFocus) editor.focus();
  }, [autoFocus, editor]);

  const items = useMemo<Item[]>(() => {
    const add = (
      key: string,
      title: string,
      subtext: string,
      aliases: string[],
      icon: React.ReactNode,
      block: any,
    ): Item => ({
      key,
      title,
      group: BLOCKS,
      subtext,
      aliases,
      icon,
      onItemClick: () => insertBlocks(editor, [block]),
    });
    const list: Item[] = [
      add("text", "Text", "Just start writing.", ["paragraph", "p"], <Type size={16} />, {
        type: "paragraph",
      }),
      add("h1", "Heading 1", "Big section heading.", ["h1", "title"], <Heading1 size={16} />, {
        type: "heading",
        props: { level: 1 },
      }),
      add("h2", "Heading 2", "Medium section heading.", ["h2"], <Heading2 size={16} />, {
        type: "heading",
        props: { level: 2 },
      }),
      add("h3", "Heading 3", "Small section heading.", ["h3"], <Heading3 size={16} />, {
        type: "heading",
        props: { level: 3 },
      }),
      add(
        "bullet",
        "Bulleted list",
        "A simple bulleted list.",
        ["ul", "bullets"],
        <List size={16} />,
        {
          type: "bulletListItem",
        },
      ),
      add(
        "number",
        "Numbered list",
        "A list with numbering.",
        ["ol", "numbers"],
        <ListOrdered size={16} />,
        {
          type: "numberedListItem",
        },
      ),
      add(
        "todo",
        "To-do list",
        "Track tasks with a checklist.",
        ["checkbox", "task"],
        <SquareCheck size={16} />,
        {
          type: "checkListItem",
        },
      ),
      add("quote", "Quote", "Capture a quote.", ["blockquote"], <Quote size={16} />, {
        type: "quote",
      }),
      add(
        "callout",
        "Callout",
        "Make writing stand out.",
        ["note", "tip"],
        <MessageSquare size={16} />,
        {
          type: "callout",
          props: { color: "gray", icon: "💡" },
        },
      ),
      add("code", "Code", "Capture a code snippet.", ["codeblock"], <Code2 size={16} />, {
        type: "codeBlock",
      }),
      add(
        "divider",
        "Divider",
        "Visually divide blocks.",
        ["hr", "line", "separator"],
        <Minus size={16} />,
        {
          type: "divider",
        },
      ),
      add("table", "Table", "Add a simple table.", ["grid"], <Table2 size={16} />, {
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [[], [], []] }, { cells: [[], [], []] }],
        },
      }),
      {
        key: "image",
        title: "Image",
        group: BLOCKS,
        subtext: "Upload or paste an image.",
        aliases: ["picture", "photo", "upload"],
        icon: <ImageIcon size={16} />,
        onItemClick: () => insertBlocks(editor, [{ type: "image" }]),
      },
    ];
    for (const snippet of snippets)
      list.push({
        key: `snippet:${snippet.id}`,
        title: `Snippet: ${snippet.name}`,
        group: "Snippets",
        subtext: "Insert this saved reply.",
        aliases: [snippet.name, "snippet"],
        icon: <Scissors size={16} />,
        onItemClick: () => insertBlocks(editor, stripIds(snippet.blocks)),
      });
    if (signature?.length)
      list.push({
        key: "signature",
        title: "Signature",
        group: "Snippets",
        subtext: "Add your signature here.",
        aliases: ["sign", "sig"],
        icon: <PenLine size={16} />,
        onItemClick: () => insertBlocks(editor, stripIds(signature)),
      });
    return list;
  }, [editor, snippets, signature]);

  return (
    <div
      className={cn("easel-editor easel-mail-editor", className)}
      data-font="default"
      data-small-text="false"
    >
      <BlockNoteView
        editor={editor}
        theme={theme === "system" ? undefined : theme}
        slashMenu={false}
        sideMenu={false}
        comments={false}
        className="easel-blocknote"
        onChange={() => onChangeRef.current?.(editor.document)}
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            submitRef.current?.();
          }
        }}
      >
        <SuggestionMenuController<(query: string) => Promise<Item[]>>
          triggerCharacter="/"
          suggestionMenuComponent={SlashMenu as any}
          onItemClick={(item) => item.onItemClick()}
          getItems={async (query) => {
            const q = query.trim().toLowerCase();
            if (!q)
              return items
                .filter((i) => i.group !== "Snippets" || i.key !== "signature")
                .slice(0, 40);
            return items.filter(
              (i) =>
                i.title.toLowerCase().includes(q) ||
                i.aliases?.some((a) => a.toLowerCase().includes(q)),
            );
          }}
        />
        <SuggestionMenuController<(query: string) => Promise<MentionItem[]>>
          triggerCharacter="@"
          suggestionMenuComponent={MentionMenu}
          getItems={(query) => mailMentionItems(editor, query, (p) => mentionRef.current?.(p))}
        />
      </BlockNoteView>
    </div>
  );
}

/**
 * The @ menu in an email: things that still mean something in someone else's inbox. A person
 * goes in by name (and is copied in); an Easel page goes in as a link; a date as words.
 */
async function mailMentionItems(
  editor: any,
  query: string,
  onPerson: (p: { address: string; name: string | null }) => void,
): Promise<MentionItem[]> {
  const q = query.trim();
  const put = (content: unknown[]) => {
    editor.suggestionMenus.clearQuery();
    editor.suggestionMenus.closeMenu();
    editor.insertInlineContent([...content, " "]);
  };
  const [contacts, pages] = await Promise.all([
    apiGet<{ contacts: ContactDTO[] }>(`/api/mail/contacts?q=${encodeURIComponent(q)}`)
      .then((r) => r.contacts.slice(0, 5))
      .catch(() => [] as ContactDTO[]),
    q
      ? apiGet<{ hits: { pageId: string; title: string; icon?: unknown; kind?: string }[] }>(
          `/api/search?q=${encodeURIComponent(q)}&limit=5&titleOnly=1`,
        )
          .then((r) => r.hits.slice(0, 4))
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  const people: MentionItem[] = contacts.map((c) => ({
    kind: "user",
    group: "People",
    title: c.name || c.address,
    subtitle: c.name ? c.address : undefined,
    avatarUrl: c.avatarUrl ?? null,
    onItemClick: () => {
      put([{ type: "text", text: `@${c.name || c.address}`, styles: { bold: true } }]);
      onPerson({ address: c.address, name: c.name });
    },
  }));
  const pageItems: MentionItem[] = pages.map((p) => ({
    kind: "page",
    group: "Link to page",
    title: p.title || "Untitled",
    pageIcon: p.icon,
    pageKind: p.kind === "database" ? "database" : "page",
    onItemClick: () =>
      put([
        {
          type: "link",
          href: `${window.location.origin}/${p.pageId}`,
          content: [{ type: "text", text: p.title || "Untitled", styles: {} }],
        },
      ]),
  }));
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d;
  };
  const monday = (() => {
    const d = new Date();
    d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
    return d;
  })();
  const fmt = (d: Date) =>
    d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const dates: MentionItem[] = (
    [
      ["Today", day(0)],
      ["Tomorrow", day(1)],
      ["Next Monday", monday],
      ["Next week", day(7)],
    ] as const
  )
    .filter(([name]) => !q || name.toLowerCase().includes(q.toLowerCase()))
    .map(([name, d]) => ({
      kind: "date",
      group: "Date",
      title: name,
      subtitle: fmt(d),
      onItemClick: () => put([{ type: "text", text: fmt(d), styles: {} }]),
    }));
  return [...people, ...pageItems, ...dates];
}
