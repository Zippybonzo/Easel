"use client";

import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Check,
  Copy,
  CopyPlus,
  Database,
  Lock,
  Scissors,
  SquareSlash,
  Trash2,
  WifiOff,
} from "@/ui/icons";
import { en } from "@blocknote/core/locales";
import { useBlockNoteEditor, useCreateBlockNote, useSelectedBlocks } from "@blocknote/react";
import {
  AddCommentButton,
  BasicTextStyleButton,
  CreateLinkButton,
  FileCaptionButton,
  FilePanelController,
  FileReplaceButton,
  FloatingComposerController,
  FormattingToolbar,
  FormattingToolbarController,
  SideMenuController,
  SuggestionMenuController,
  TableCellMergeButton,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { Selection } from "@tiptap/pm/state";
import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
// Not "@blocknote/core/fonts/inter.css": it declares a second "Inter" (static v12 files) over
// next/font's, so the editor would fetch four more fonts and swap typeface mid-load. The theme
// points --bn-font-family at the app's own Inter (theme/notion.css).
import "@blocknote/shadcn/style.css";
import { useAi } from "@/ai/context";
import { type SchemaSource, describeSchema, normaliseBlocks } from "@/lib/block-schema";
import { apiGet } from "@/lib/fetcher";
import { isMac } from "@/lib/keyboard";
import { inlineToPlain } from "@/lib/rich-text";
import { uploadFile } from "@/lib/upload";
import {
  announceSuggestions,
  setEditMode,
  useEditMode,
  useSuggestionsOf,
} from "@/suggestions/client";
import { useOptionalWorkspace, useTheme } from "@/ui/app/providers";
import { useShell } from "@/ui/app/shell";
import { Button } from "@/ui/button";
import { requestComment } from "@/ui/comments/compose-request";
import { useMentionAccessNote } from "@/ui/comments/mention-access";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { PageBodySkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { AGENT_TOAST_EVENT, agentMentionExtension } from "./agent-mention";
import { renderCollabCursor } from "./ai/cursors";
import { AiLayer } from "./ai/layer";
import { aiExtension } from "./ai/plugin";
import { AskAiButton, EditImageButton } from "./ai/toolbar";
import { AlignButton } from "./align-button";
import { blockMarqueeExtension, marqueeBlocks, selectCaretBlocks } from "./block-marquee";
import { BlockMarqueeLayer } from "./block-marquee-layer";
import { copyBlockLink } from "./block-menu";
import { BlockSideMenu } from "./block-side-menu";
import { EaselEditorContext } from "./blocks/editor-context";
import { codeHighlightExtension } from "./code-highlight";
import { rememberEditorUser, takeProvider } from "./collab/pool";
import { type ConnectionStatus, EaselProvider } from "./collab/provider";
import { BlockColorContextItem, TextColorButton } from "./color-menu";
import { EaselThreadStore } from "./comments-store";
import { singlePastedUrl } from "./embed-url";
import { type EmojiItem, emojiItems } from "./emoji-items";
import { createFilePanel } from "./file-panel";
import { createFloatingComposer } from "./floating-composer";
import { pasteAtTop, pasteLines, undoBoundary } from "./insert-lines";
import { guardDetachedView, liveView } from "./live-view";
import { markdownShortcutsExtension } from "./markdown-shortcuts";
import { atMenuItems, pageLinkItems } from "./mention-items";
import { type Box, blockMenuAnchor, unionBox } from "./menu-anchor";
import { REMINDER_HINT, needsReminderHint } from "./natural-date";
import { canIndentBlock, inFirstTableCell, indentBlocks, indentSelection } from "./nesting";
import { numberedIndexExtension } from "./numbered-index";
import { pasteFiles, shouldPasteAsFiles } from "./paste-files";
import { plainPasteText } from "./paste-lines";
import { gridFromFile, gridFromText, isBlankEditorDocument, tableBlockOf } from "./paste-table";
import type { PastedGrid } from "./paste-table";
import { PasteTableMenu, type PastedTable } from "./paste-table-menu";
import { pageToMention } from "./paste-url";
import { PasteUrlMenu, type PastedUrl, mentionPastedPage } from "./paste-url-menu";
import { easelSchemaWithColumns, multiColumnDropCursor } from "./schema";
import { type SlashItem, buildSlashItems, filterSlashItems } from "./slash-menu";
import {
  type SpellMenu,
  onSpellcheckToggle,
  personalSpellcheck,
  setSpellcheckEnabled,
  setWorkspaceSpellcheck,
  spellMenuAt,
  spellcheckExtension,
} from "./spellcheck/plugin";
import { SuggestLayer } from "./suggest/layer";
import { suggestExtension } from "./suggest/plugin";
import { type SuggestSession, useSuggestSession } from "./suggest/session";
import { EmojiMenu, type MentionItem, MentionMenu, SlashMenu } from "./suggestion-menu";
import { parseSyncedClipboard } from "./synced";
import { TableControls } from "./table-controls";
import { addRowFromLastCell, tableEditingExtension } from "./table-editing";
import { installTodoTick } from "./todo-tick";
import {
  TEXT_TYPES,
  TURN_INTO,
  TURN_INTO_SPECIAL,
  turnIntoCombo,
  turnIntoFromKey,
  turnIntoSpecial,
} from "./turn-into";
import { TurnIntoButton } from "./turn-into-button";
import { canTurnIntoDatabase, turnIntoDatabase } from "./turn-into-database";

const NO_URL_MENU_BLOCKS = new Set(["codeBlock", "table"]);

/**
 * React events bubble along the component tree, not the DOM, so this editor's handlers also
 * hear events from anything a block portals elsewhere: a row peek or dialog opened from a
 * linked database, which holds an editor of its own. Those are not this editor's to handle.
 */
const inOwnDom = (e: React.SyntheticEvent) =>
  e.target instanceof Node && (e.currentTarget as Element).contains(e.target);

function pasteSyncedCopy(editor: any, html: string): boolean {
  const ref = parseSyncedClipboard(html);
  if (!ref) return false;
  const current = editor.getTextCursorPosition().block;
  const copy = {
    type: "syncedBlock",
    props: { sourcePageId: ref.pageId, sourceBlockId: ref.blockId },
  };
  const empty = Array.isArray(current.content) && current.content.length === 0;
  if (empty && current.type === "paragraph") editor.replaceBlocks([current.id], [copy]);
  else editor.insertBlocks([copy], current.id, "after");
  return true;
}

function FileOnlyReplaceButton() {
  const editor = useBlockNoteEditor<any, any, any>();
  const blocks = useSelectedBlocks(editor);
  const block = blocks.length === 1 ? (blocks[0] as any) : undefined;
  const accepts = block
    ? (editor.schema.blockSpecs as any)[block.type]?.implementation?.meta?.fileBlockAccept
    : undefined;
  return accepts ? <FileReplaceButton /> : null;
}

const dictionary = {
  ...en,
  placeholders: {
    ...en.placeholders,
    default: "Press ‘/’ for commands",
    emptyDocument: "Press ‘/’ for commands",
  },
  toggle_blocks: {
    ...en.toggle_blocks,
    add_block_button: "Empty toggle. Click or drop blocks inside.",
  },
  file_blocks: {
    ...en.file_blocks,
    add_button_text: {
      ...en.file_blocks.add_button_text,
      image: "Add an image",
      video: "Embed or upload a video",
      audio: "Embed or upload audio",
      file: "Upload or embed a file",
      pdf: "Upload or embed a PDF",
    },
  },
};

/** With the writing tools on, an empty line says Space opens them, as Notion's does. */
const aiDictionary = {
  ...dictionary,
  placeholders: {
    ...dictionary.placeholders,
    default: "Press ‘space’ for AI, ‘/’ for commands",
    emptyDocument: "Press ‘space’ for AI, ‘/’ for commands",
  },
};

const snapshotSchema = describeSchema(easelSchemaWithColumns as unknown as SchemaSource);

function sanitizeBlocks(input: unknown): any[] | undefined {
  const blocks = normaliseBlocks(input, snapshotSchema);
  return blocks.length ? blocks : undefined;
}

export type EditorUser = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string | null;
};

type PageEditorProps = {
  pageId: string;
  user: EditorUser;
  initialContent?: any[];
  editable: boolean;
  font?: "default" | "serif" | "mono";
  smallText?: boolean;
  teamspaceId?: string | null;
  onReady?: (editor: any) => void;
  /**
   * The page body is on screen: the saved copy shown while the live one connects, or the live
   * editor itself when there is nothing saved to show. For a page's reveal (see page-view).
   */
  onShown?: () => void;
  /** When and by whom the page was last edited, as the server knows it. */
  edited?: { at: string | null; by: string | null };
  /** Show the AI bar at the foot of the page (a page's own body, or a row's in its peek). */
  aiDock?: boolean;
};

function EditorSkeleton({
  font,
  smallText,
}: { font: "default" | "serif" | "mono"; smallText: boolean }) {
  return (
    <div className="easel-editor relative" data-font={font} data-small-text={smallText}>
      {/* The same shape the route's loading screen drew, so nothing jumps when this takes over. */}
      <PageBodySkeleton />
    </div>
  );
}

export function PageEditor(props: PageEditorProps) {
  return <PageEditorSession key={`${props.pageId}:${props.user.id}`} {...props} />;
}

function PageEditorSession(props: PageEditorProps) {
  const { pageId, user, font = "default", smallText = false, initialContent } = props;
  const userId = user.id;
  const [provider, setProvider] = useState<EaselProvider | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [readOnlyReason, setReadOnlyReason] = useState<string | null>(null);
  const [synced, setSynced] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);

  const threadStore = useMemo(() => new EaselThreadStore(pageId, userId), [pageId, userId]);
  const [threadsReady, setThreadsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setThreadsReady(false);
    threadStore.ready().finally(() => {
      if (!cancelled) setThreadsReady(true);
    });
    return () => {
      cancelled = true;
      threadStore.release();
    };
  }, [threadStore]);

  useEffect(() => {
    rememberEditorUser(userId);
    // Opened when the link was followed, if it was (see ./collab/pool), else now.
    const next = takeProvider(pageId, userId) ?? new EaselProvider(pageId, undefined, userId);
    setProvider(next);
    return () => {
      try {
        next.destroy();
      } catch {}
    };
  }, [pageId, userId]);

  useEffect(() => {
    if (!provider) return;
    const off = provider.onStatus((s, reason) => {
      setStatus(s);
      if (s === "readonly") setReadOnlyReason(reason ?? "You have view-only access");
    });
    const offSynced = provider.onSynced(() => setSynced(true));
    const offCustom = provider.onCustom((event) => {
      if (event === "comments_changed") window.dispatchEvent(new Event("easel:comments-changed"));
      if (event === "suggestions_changed") announceSuggestions(pageId);
      if (event === "document_replaced")
        window.dispatchEvent(new CustomEvent("easel:document-replaced", { detail: { pageId } }));
      // Locked or unlocked in another tab: the page header follows (see page-view).
      if (event === "lock_changed")
        window.dispatchEvent(new CustomEvent("easel:lock-changed", { detail: { pageId } }));
    });
    return () => {
      off();
      offSynced();
      offCustom();
    };
  }, [provider]);

  useEffect(installTodoTick, []);

  // Suggesting: the editor works on a copy of the page and what you change is kept as
  // suggestions (./suggest/session). Editors pick the mode in the topbar; someone who can only
  // comment starts in it, where the page lets them.
  const { toast } = useToast();
  const { payload: suggestionPayload } = useSuggestionsOf(pageId);
  const canSuggest = suggestionPayload ? suggestionPayload.rights.suggest : props.editable;
  const [mode] = useEditMode(pageId, { edit: props.editable, suggest: canSuggest });
  const mineOpen = useMemo(
    () =>
      suggestionPayload
        ? suggestionPayload.suggestions.filter(
            (s) => s.target === "block" && s.author.id === userId,
          )
        : null,
    [suggestionPayload, userId],
  );
  const session = useSuggestSession(
    pageId,
    provider && synced ? provider.doc : null,
    mode === "suggesting" && canSuggest,
    mineOpen,
    suggestionPayload?.recentlyResolved ?? null,
    (message) => toast(message, { tone: "error" }),
  );

  useEffect(() => {
    provider?.setUser({
      id: user.id,
      name: user.name,
      color: user.color,
      avatarUrl: user.avatarUrl,
    });
  }, [provider, user.id, user.name, user.color, user.avatarUrl]);

  useEffect(() => {
    if ((status === "disconnected" || status === "readonly") && provider?.hasLocal)
      setLocalOpen(true);
  }, [status, provider]);

  // A page opened before in this browser can be edited straight from the copy stored here,
  // without waiting for the server: Yjs merges whatever the server has when it syncs. Only when
  // that copy is current, though (the viewer made the last edit, or the copy matched the server
  // after it), so a page someone else has changed since doesn't flash its old text first.
  const editedAt = props.edited?.at ?? null;
  const editedBy = props.edited?.by ?? null;
  useEffect(() => {
    if (!provider) return;
    let live = true;
    void provider.localCopy().then(({ editable, syncedAt }) => {
      if (!live || !editable) return;
      const lastEdit = editedAt ? Date.parse(editedAt) : 0;
      if (editedBy === userId || (syncedAt > 0 && syncedAt >= lastEdit)) setLocalOpen(true);
    });
    return () => {
      live = false;
    };
  }, [provider, editedAt, editedBy, userId]);

  // What the server last saved, shown at once while the live copy connects: reading a page
  // never waits on the websocket, the page's object waking up or its comments. The live editor
  // mounts underneath, hidden, and takes over once it has drawn the document (y-prosemirror
  // fills the view a tick after it mounts), so nothing blinks or jumps at the handover.
  const previewable = useMemo(() => hasSavedContent(initialContent), [initialContent]);
  const [handedOver, setHandedOver] = useState(false);
  const live = !!provider && (synced || localOpen) && threadsReady;
  const offline = status === "disconnected" || status === "readonly";
  const previewing = previewable && !handedOver && !offline;
  const liveRef = useRef<HTMLDivElement | null>(null);
  const onShown = props.onShown;
  const shown = useRef(false);
  const markShown = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    onShown?.();
  }, [onShown]);
  const onReady = props.onReady;
  const onLiveReady = useCallback(
    (editor: any) => {
      onReady?.(editor);
      let frames = 0;
      const check = () => {
        const drawn = liveRef.current?.querySelector(".bn-block-content");
        if (drawn || ++frames > HANDOVER_MAX_FRAMES) {
          setHandedOver(true);
          markShown();
          return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    },
    [onReady, markShown],
  );

  if (!live && !previewing) {
    if (status === "disconnected" || status === "readonly")
      return (
        <div className="easel-editor relative" data-font={font} data-small-text={smallText}>
          <div
            className="mb-3 flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]"
            role="status"
          >
            {status === "disconnected" ? (
              <WifiOff size={14} className="shrink-0" />
            ) : (
              <Lock size={14} className="shrink-0" />
            )}
            <span className="min-w-0 [text-wrap:pretty]">
              {status === "disconnected"
                ? "Reconnecting… This is the last saved version. You can edit again once the connection is back."
                : readOnlyReason}
            </span>
          </div>
          <ReadOnlyEditor content={initialContent ?? []} font={font} smallText={smallText} />
        </div>
      );
    return <EditorSkeleton font={font} smallText={smallText} />;
  }

  return (
    <div className="relative">
      {previewing ? (
        <SavedPreview
          content={initialContent ?? []}
          font={font}
          smallText={smallText}
          onShown={markShown}
        />
      ) : null}
      {live && provider ? (
        <div
          ref={liveRef}
          className={previewing ? "easel-editor-incoming" : undefined}
          aria-hidden={previewing || undefined}
          inert={previewing || undefined}
        >
          <CollaborativeEditor
            {...props}
            onReady={onLiveReady}
            provider={provider}
            threadStore={threadStore}
            status={status}
            readOnlyReason={readOnlyReason}
            session={session}
            // Suggesting before your copy of the page is ready reads, rather than editing the
            // live page by mistake.
            viewing={mode === "viewing" || (mode === "suggesting" && !session)}
            onStopSuggesting={() => {
              void session
                ?.flush()
                .finally(() => setEditMode(pageId, props.editable ? "editing" : "viewing"));
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Frames to wait for the live editor to draw before handing over anyway (about half a second). */
const HANDOVER_MAX_FRAMES = 30;

/** Whether a saved document has anything worth showing before the live one arrives. */
function hasSavedContent(blocks: unknown): boolean {
  if (!Array.isArray(blocks)) return false;
  return blocks.some((block) => {
    const b = block as { type?: string; content?: unknown; children?: unknown[] } | null;
    if (!b) return false;
    if (b.type && b.type !== "paragraph") return true;
    if (Array.isArray(b.content) ? b.content.length > 0 : !!b.content) return true;
    return Array.isArray(b.children) && b.children.length > 0;
  });
}

/** The saved copy, read-only, while the live editor connects. */
function SavedPreview({
  content,
  font,
  smallText,
  onShown,
}: {
  content: any[];
  font: "default" | "serif" | "mono";
  smallText: boolean;
  onShown: () => void;
}) {
  useEffect(() => {
    const frame = requestAnimationFrame(onShown);
    return () => cancelAnimationFrame(frame);
  }, [onShown]);
  return (
    <div className="easel-editor-saved">
      <ReadOnlyEditor content={content} font={font} smallText={smallText} />
    </div>
  );
}

function CollaborativeEditor({
  pageId,
  user,
  editable,
  font = "default",
  smallText = false,
  teamspaceId = null,
  onReady,
  aiDock = false,
  provider,
  threadStore,
  status,
  readOnlyReason,
  session,
  viewing,
  onStopSuggesting,
}: PageEditorProps & {
  provider: EaselProvider;
  threadStore: EaselThreadStore;
  status: ConnectionStatus;
  readOnlyReason: string | null;
  /** Suggesting: the editor is bound to this copy of the page instead of the live one. */
  session: SuggestSession | null;
  /** Viewing mode: read-only even for someone who can edit. */
  viewing: boolean;
  onStopSuggesting: () => void;
}) {
  const { openPanel } = useShell();
  const { theme } = useTheme();
  const ai = useAi();
  const aiWriting = ai.can("writing") && editable;
  const { toast } = useToast();
  // A comment that @-mentions someone who can't open the page says so, and offers to share it.
  const mentioned = useRef<{ id: string; name: string }[]>([]);
  const noteAccess = useMentionAccessNote(pageId, mentioned.current);
  const noteAccessRef = useRef(noteAccess);
  noteAccessRef.current = noteAccess;
  useEffect(() => {
    threadStore.onPosted = (posted, people) => {
      for (const person of people) {
        if (!mentioned.current.some((m) => m.id === person.id)) mentioned.current.push(person);
      }
      noteAccessRef.current(posted);
    };
    return () => {
      threadStore.onPosted = null;
    };
  }, [threadStore]);
  // An @-mentioned agent's hints and refusals ("Type what Writer should do…") arrive as events.
  const pageIdRef = useRef<string | null>(pageId);
  pageIdRef.current = pageId;
  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; tone: "info" | "error" }>).detail;
      if (detail?.message) toast(detail.message, detail.tone === "error" ? { tone: "error" } : {});
    };
    window.addEventListener(AGENT_TOAST_EVENT, onToast);
    return () => window.removeEventListener(AGENT_TOAST_EVENT, onToast);
  }, [toast]);
  const [pastedUrl, setPastedUrl] = useState<PastedUrl | null>(null);
  const closePasteMenu = useCallback(() => setPastedUrl(null), []);
  // A spreadsheet range, CSV or .csv file landed on the empty page as a table; the menu offers
  // the database it most likely is (see ./paste-table-menu.tsx).
  const [pastedTable, setPastedTable] = useState<PastedTable | null>(null);
  const closeTableMenu = useCallback(() => setPastedTable(null), []);
  const placeTable = (ed: any, grid: PastedGrid, title?: string) => {
    const at = ed.getTextCursorPosition()?.block ?? ed.document[0];
    if (!at) return false;
    undoBoundary(ed);
    let id: string | undefined;
    try {
      id = ed.replaceBlocks([at.id], [tableBlockOf(grid)]).insertedBlocks?.[0]?.id;
    } catch {
      return false;
    }
    undoBoundary(ed);
    if (!id) return true;
    requestAnimationFrame(() => {
      const el = liveView(ed)?.dom.querySelector(`[data-id="${CSS.escape(id!)}"]`);
      const rect = el?.getBoundingClientRect();
      if (rect) setPastedTable({ blockId: id!, grid, title, left: rect.left, top: rect.bottom });
    });
    return true;
  };
  const placeTableRef = useRef(placeTable);
  placeTableRef.current = placeTable;
  const editorContext = useMemo(
    () => ({
      pageId,
      teamspaceId,
      userId: user.id,
      userName: user.name,
      doc: provider.doc,
      awareness: provider.awareness,
    }),
    [pageId, teamspaceId, user.id, user.name, provider],
  );
  const fragment = useMemo(
    () => (session?.doc ?? provider.doc).getXmlFragment("document"),
    [provider, session?.doc],
  );

  const resolveUsers = useCallback(async (userIds: string[]) => {
    if (!userIds.length) return [];
    const res = await apiGet<{ users: { id: string; name: string; avatarUrl: string | null }[] }>(
      `/api/members?ids=${userIds.join(",")}`,
    );
    return res.users.map((u) => ({
      id: u.id,
      username: u.name,
      avatarUrl: u.avatarUrl ?? "",
    }));
  }, []);

  const editor = useCreateBlockNote(
    {
      schema: easelSchemaWithColumns,
      dropCursor: multiColumnDropCursor,
      dictionary: aiWriting ? aiDictionary : dictionary,
      collaboration: {
        provider: (session?.provider ?? provider) as any,
        fragment,
        // The whole identity the provider announces (provider.setUser above), not just what
        // BlockNote draws: BlockNote writes this over the awareness "user" field, and without
        // the id peers can't tell who else has the page open (mention-items' presentPeople).
        user: {
          id: user.id,
          name: user.name,
          color: user.color,
          avatarUrl: user.avatarUrl,
        } as { name: string; color: string },
        showCursorLabels: "activity",
        renderCursor: renderCollabCursor as any,
      },
      comments: { threadStore: threadStore as any },
      resolveUsers,
      uploadFile: async (file: File) => {
        const fileId = await uploadFile(file, { teamspaceId });
        return `/api/files/${fileId}`;
      },
      pasteHandler: ({ event, editor: ed, defaultPasteHandler }) => {
        if (shouldPasteAsFiles(event)) {
          event.preventDefault();
          void pasteFiles(ed, Array.from(event.clipboardData?.files ?? []), { teamspaceId });
          return true;
        }
        const html = event.clipboardData?.getData("text/html") ?? "";
        if (html && pasteSyncedCopy(ed, html)) {
          event.preventDefault();
          return true;
        }
        // A spreadsheet range (or CSV) pasted onto an empty page: a table, offered as a database.
        const grid =
          pageId && isBlankEditorDocument(ed.document)
            ? gridFromText(event.clipboardData?.getData("text/plain"))
            : null;
        if (grid && placeTableRef.current(ed, grid)) {
          event.preventDefault();
          return true;
        }
        // Lines of plain text (a PDF, a terminal, a text file) become a block each.
        // A link copied with its line break is still just a link: it gets the link treatment.
        const url = singlePastedUrl(event.clipboardData?.getData("text/plain"));
        const lines = url ? null : plainPasteText(event.clipboardData);
        if (lines !== null && pasteLines(ed, lines)) {
          event.preventDefault();
          return true;
        }
        const view = liveView(ed);
        if (!url || !view || !view.state.selection.empty) return defaultPasteHandler();
        const block = ed.getTextCursorPosition().block as any;
        if (NO_URL_MENU_BLOCKS.has(block.type)) return defaultPasteHandler();
        if (ed.schema.blockSchema[block.type]?.content !== "inline") return defaultPasteHandler();
        event.preventDefault();
        const from = view.state.selection.from;
        ed.insertInlineContent([{ type: "link", href: url, content: url }] as any);
        const pasted: PastedUrl = {
          url,
          from,
          to: from + url.length,
          blockId: block.id,
          left: 0,
          top: 0,
        };
        // A link to one of the workspace's own pages becomes its mention at once, as its own
        // undo step: ⌘Z (or "URL" in the menu) gives the link back.
        const mentionId = pageToMention(url, location.origin);
        if (mentionId) {
          undoBoundary(ed);
          if (mentionPastedPage(ed, pasted, mentionId)) pasted.mentioned = mentionId;
          undoBoundary(ed);
        }
        const coords = view.coordsAtPos(
          pasted.mentioned ? from : Math.min(from + url.length, view.state.doc.content.size),
        );
        setPastedUrl({ ...pasted, left: coords.left, top: coords.bottom });
        return true;
      },
      tables: { headers: true, cellBackgroundColor: true, cellTextColor: true, splitCells: true },
      trailingBlock: true,
      animations: false,
      extensions: [
        codeHighlightExtension(),
        numberedIndexExtension(),
        markdownShortcutsExtension(),
        agentMentionExtension(() => pageIdRef.current),
        blockMarqueeExtension(),
        tableEditingExtension(),
        aiExtension(provider.awareness),
        suggestExtension(),
        spellcheckExtension(),
      ],
    },
    // A suggesting copy (and each fresh one) gets its own editor, bound to it.
    [pageId, session?.version ?? 0],
  );
  guardDetachedView(editor);

  useEffect(() => {
    if (!editor) return;
    threadStore.anchorBlock = () => {
      try {
        return (editor.getTextCursorPosition().block as any)?.id ?? null;
      } catch {
        return null;
      }
    };
  }, [editor, threadStore]);

  // The block under the pointer when the right-click menu opened; menu actions act on it
  // rather than on wherever the caret happens to be.
  const contextBlockId = useRef<string | null>(null);

  const onCommentClick = useRef<(e: React.MouseEvent) => void>(() => {});
  onCommentClick.current = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!inOwnDom(e)) return;
    const mark = (e.target as Element | null)?.closest?.("[data-bn-thread-id]");
    if (!mark || mark.getAttribute("data-orphan") === "true") return;
    const threadId = mark.getAttribute("data-bn-thread-id");
    if (!threadId) return;
    openPanel("comments");
    requestComment({ kind: "focus", pageId, threadId });
  };

  useEffect(() => {
    if (editor) onReady?.(editor);
  }, [editor, onReady]);

  // A .csv (or .tsv) dropped onto the empty page: its rows as a table, offered as a database,
  // instead of an attachment. A bigger file than a database draft takes stays an attachment.
  useEffect(() => {
    if (!editor || !pageId) return;
    const onDrop = (e: DragEvent) => {
      const view = liveView(editor);
      if (!view || !(e.target instanceof Node) || !view.dom.contains(e.target)) return;
      const files = e.dataTransfer?.files;
      const file = files?.length === 1 ? files[0] : null;
      if (!file || !isDelimitedFile(file)) return;
      if (!editor.isEditable || !isBlankEditorDocument(editor.document)) return;
      e.preventDefault();
      e.stopPropagation();
      void file
        .text()
        .then((text) => {
          const grid = gridFromFile(text);
          const title = file.name.replace(/\.[^.]+$/, "").slice(0, 200);
          if (!grid || !placeTableRef.current(editor, grid, title))
            void pasteFiles(editor, [file], { teamspaceId });
        })
        .catch(() => toast("Couldn’t read that file", { tone: "error" }));
    };
    window.addEventListener("drop", onDrop, true);
    return () => window.removeEventListener("drop", onDrop, true);
  }, [editor, pageId, teamspaceId, toast]);

  // A block dragged by its handle lands selected as a block, as in Notion. ProseMirror selects
  // its text instead, which brought the formatting toolbar up over the blocks around it.
  useEffect(() => {
    if (!editor) return;
    let byHandle = false;
    const onDragStart = (e: DragEvent) => {
      byHandle = e.target instanceof Element && !!e.target.closest(".bn-side-menu");
    };
    const onDragEnd = () => {
      byHandle = false;
    };
    const onDrop = (e: DragEvent) => {
      if (!byHandle) return;
      byHandle = false;
      const view = liveView(editor);
      if (!view || !(e.target instanceof Node) || !view.dom.contains(e.target)) return;
      requestAnimationFrame(() => {
        if (liveView(editor) === view && !view.state.selection.empty)
          selectCaretBlocks(editor, view);
      });
    };
    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("dragend", onDragEnd, true);
    // Bubbling, so ProseMirror has placed the block (and its selection) by the time this runs.
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragstart", onDragStart, true);
      document.removeEventListener("dragend", onDragEnd, true);
      document.removeEventListener("drop", onDrop);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const focusStart = () => {
      const firstBlock = editor.document[0];
      if (!firstBlock) return;
      editor.focus();
      editor.setTextCursorPosition(firstBlock, "start");
    };
    window.addEventListener("easel:focus-editor-start", focusStart);
    // Lines pasted into the page title past its first line land at the top of the body. The
    // event is claimed at once so the title knows it was taken, and filled in after the title
    // has its line, when the caret moves here.
    const pasteIntoBody = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; text?: string } | null>).detail;
      if (detail?.pageId !== pageId || typeof detail.text !== "string") return;
      if (!editor.isEditable || !liveView(editor)) return;
      event.preventDefault();
      const text = detail.text;
      queueMicrotask(() => void pasteAtTop(editor, text).catch(() => {}));
    };
    window.addEventListener("easel:paste-into-body", pasteIntoBody);
    const hash = location.hash.startsWith("#block-") ? location.hash.slice(7) : "";
    // The deep-link scroll and its flash are cancelled if the editor goes before they finish.
    let scrollFrame = 0;
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    let flashed: HTMLElement | null = null;
    if (hash) {
      scrollFrame = requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(
          `[data-node-type="blockContainer"][data-id="${CSS.escape(hash)}"]`,
        );
        if (!el) return;
        el.scrollIntoView({ block: "center" });
        el.classList.add("easel-block-flash");
        flashed = el;
        flashTimer = setTimeout(() => {
          el.classList.remove("easel-block-flash");
          flashed = null;
        }, 2000);
      });
    }
    return () => {
      window.removeEventListener("easel:focus-editor-start", focusStart);
      window.removeEventListener("easel:paste-into-body", pasteIntoBody);
      cancelAnimationFrame(scrollFrame);
      clearTimeout(flashTimer);
      flashed?.classList.remove("easel-block-flash");
    };
  }, [editor, pageId]);

  const aiSlash = useMemo(
    () => ({
      writing: ai.can("writing"),
      blocks: ai.can("blocks"),
      images: ai.can("images"),
      customAgents: ai.can("customAgents"),
    }),
    [ai],
  );
  const slashItems = useMemo(
    () =>
      editor
        ? buildSlashItems(editor, {
            pageId,
            teamspaceId,
            onError: (message) => toast(message, { tone: "error" }),
            ai: Object.values(aiSlash).some(Boolean) ? aiSlash : undefined,
          })
        : [],
    [editor, pageId, teamspaceId, toast, aiSlash],
  );

  const FilePanel = useMemo(() => createFilePanel({ teamspaceId }), [teamspaceId]);
  const FloatingComposer = useMemo(
    () => createFloatingComposer({ id: user.id, name: user.name, avatarUrl: user.avatarUrl }),
    [user.id, user.name, user.avatarUrl],
  );

  const [spellMenu, setSpellMenu] = useState<SpellMenu | null>(null);
  const [spellOn, setSpellOn] = useState(true);
  const workspaceSpell = useOptionalWorkspace()?.workspace.spellcheck !== false;
  useEffect(() => {
    setWorkspaceSpellcheck(workspaceSpell);
  }, [workspaceSpell]);
  useEffect(() => {
    const sync = () => setSpellOn(personalSpellcheck());
    sync();
    return onSpellcheckToggle(sync);
  }, []);

  const suggesting = !!session;
  const readOnly = suggesting ? false : !editable || status === "readonly" || viewing;

  // While text or cells are selected the formatting toolbar is open, and BlockNote dismisses
  // it, refocusing the editor, on any press outside the editor's own DOM. The app's submenus
  // are portalled to the body, so that refocus landed between press and release and the item
  // under the pointer was never clicked. Presses inside a menu or dialog now leave it alone.
  const toolbarFloatingOptions = useMemo(
    () =>
      ({
        canDismiss: {
          enabled: true,
          escapeKey: true,
          outsidePress: (event: MouseEvent) => {
            const root = editor ? liveView(editor)?.dom.parentElement : null;
            const target = event.target;
            if (!root || !(target instanceof Element)) return false;
            if (root.contains(target)) return false;
            return !target.closest('[role="menu"], [role="dialog"], [role="listbox"]');
          },
        },
      }) as Record<string, unknown>,
    [editor],
  );

  if (!editor) return <EditorSkeleton font={font} smallText={smallText} />;

  const getTargetBlocks = (): any[] => {
    const marquee = marqueeBlocks(editor);
    const sel = editor.getSelection() as any;
    const picked: any[] = marquee.length ? marquee : (sel?.blocks ?? []);
    const clicked = contextBlockId.current ? editor.getBlock(contextBlockId.current) : undefined;
    if (clicked) return picked.some((b: any) => b.id === clicked.id) ? picked : [clicked];
    if (picked.length) return picked;
    const cursor = editor.getTextCursorPosition() as any;
    if (cursor?.block) return [cursor.block];
    return [];
  };
  const doCopyBlocks = async (cut = false) => {
    const blocks = getTargetBlocks();
    if (!blocks.length) return;
    try {
      const md = editor.blocksToMarkdownLossy(blocks);
      if (md) await navigator.clipboard.writeText(md);
    } catch {}
    if (cut && !readOnly) {
      editor.removeBlocks(blocks.map((b: any) => b.id ?? b));
    }
  };
  const doDuplicateBlocks = () => {
    if (readOnly) return;
    const blocks = getTargetBlocks();
    if (!blocks.length) return;
    // Copies go after the last selected block, in order: A B C becomes A B C A' B' C'.
    const copies = blocks.map((b: any) => {
      const copy = JSON.parse(JSON.stringify(b)) as Record<string, unknown>;
      const { id: _droppedId, ...rest } = copy;
      void _droppedId;
      return rest;
    });
    const last = blocks[blocks.length - 1];
    editor.insertBlocks(copies, last.id ?? last, "after");
  };
  const doDeleteBlocks = () => {
    if (readOnly) return;
    const blocks = getTargetBlocks();
    if (!blocks.length) return;
    editor.removeBlocks(blocks.map((b: any) => b.id ?? b));
  };
  const doTurnInto = (type: string, props: Record<string, unknown> = {}) => {
    if (readOnly) return;
    const blocks = getTargetBlocks();
    if (!blocks.length) return;
    for (const b of blocks) {
      try {
        editor.updateBlock(b.id ?? b, { type: type as any, props: props as any });
      } catch {}
    }
  };
  /** Notion's ⌘⌥0–9 (Ctrl+Shift+0–9 off a Mac): every selected text block, or the caret's. */
  const turnIntoByKey = (label: string): boolean => {
    if (readOnly) return false;
    const blocks = getTargetBlocks().filter((b: any) => TEXT_TYPES.has(b.type));
    if (!blocks.length) return false;
    if (label === "Page") {
      if (blocks.length !== 1) return false;
      void turnIntoSpecial(editor, blocks[0].id, "page", { pageId });
      return true;
    }
    const entry = TURN_INTO.find(([name]) => name === label);
    if (!entry) return false;
    const [, type, props] = entry;
    editor.transact(() => {
      for (const b of blocks) editor.updateBlock(b.id, { type, props } as any);
    });
    return true;
  };
  /**
   * ⌘/ opens the block's menu (Turn into, Color, Duplicate, Delete…) beside it, with the block
   * selected, so a keyboard can do everything the handle's menu does.
   */
  const openBlockMenu = (): boolean => {
    const view = liveView(editor);
    if (!view) return false;
    const ids = selectCaretBlocks(editor, view);
    const [first] = ids;
    if (!first) return false;
    const containers = ids
      .map((id) =>
        view.dom.querySelector(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`),
      )
      .filter((el): el is Element => !!el);
    const block = containers[0];
    const anchor = block?.querySelector(".bn-block-content") ?? block;
    if (!block || !anchor) return false;
    const rect = (el: Element): Box => {
      const r = (el.querySelector(".bn-block-content") ?? el).getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const whole = unionBox(containers.map(rect));
    if (!whole) return false;
    // Where the first block's text really ends, so a short line leaves room on its right.
    let text: Box | null = null;
    const inline = anchor.querySelector(".bn-inline-content");
    if (inline && containers.length === 1) {
      const range = document.createRange();
      range.selectNodeContents(inline);
      text = unionBox(
        Array.from(range.getClientRects())
          .filter((r) => r.width > 0)
          .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
      );
    }
    const at = blockMenuAnchor(whole, text, {
      width: window.innerWidth,
      height: window.innerHeight,
      left: document.getElementById("easel-main")?.getBoundingClientRect().left ?? 0,
    });
    anchor.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: at.x,
        clientY: at.y,
      }),
    );
    return true;
  };

  const caretOnFirstLine = () => {
    if (pastedUrl || editor.suggestionMenus?.shown) return false;
    const view = liveView(editor);
    if (!view?.hasFocus()) return false;
    const { selection, doc } = view.state;
    if (!selection.empty || !selection.$from.parent.isTextblock) return false;
    if (selection.$from.start() !== Selection.atStart(doc).$from.start()) return false;
    return view.endOfTextblock("up");
  };

  const onShortcut = (e: React.KeyboardEvent) => {
    if (!inOwnDom(e)) return;
    if ((e.target as Element).closest?.("[data-inline-composer]")) return;
    const mod = e.metaKey || e.ctrlKey;
    const turnInto = turnIntoFromKey(e.nativeEvent, isMac);
    if (turnInto) {
      if (pastedUrl || editor.suggestionMenus?.shown) return;
      // Taken even when nothing can change, so BlockNote's own ⌘⌥4 (a fourth heading level)
      // never answers a Notion hand reaching for a to-do.
      e.preventDefault();
      e.stopPropagation();
      turnIntoByKey(turnInto);
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && (e.key === "/" || e.code === "Slash")) {
      if (pastedUrl || editor.suggestionMenus?.shown) return;
      if (openBlockMenu()) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key === "ArrowUp" && !mod && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
      if (!caretOnFirstLine()) return;
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("easel:focus-title"));
    } else if (mod && !e.shiftKey && !e.altKey && (e.key === "]" || e.key === "[")) {
      // Notion's indent / outdent. Works from anywhere, including table cells, where Tab and
      // Shift+Tab walk between cells instead of nesting the table.
      // Only consumed when it did something, so Cmd+[ still goes Back in a read-only page.
      if (!readOnly && indentSelection(editor, e.key === "]" ? "in" : "out")) {
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (e.key === "Tab" && e.shiftKey && !mod && !e.altKey && !readOnly) {
      // Shift+Tab in a table's first cell has nowhere to go; lift the whole table instead.
      const view = liveView(editor);
      if (view && inFirstTableCell(view)) {
        e.preventDefault();
        e.stopPropagation();
        indentSelection(editor, "out");
      }
    } else if (e.key === "Tab" && !e.shiftKey && !mod && !e.altKey && !readOnly) {
      // Tab in a table's last cell would otherwise stay put; add a row, as a spreadsheet does.
      if (pastedUrl || editor.suggestionMenus?.shown) return;
      const view = liveView(editor);
      if (view && addRowFromLastCell(view)) {
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      doDuplicateBlocks();
    } else if (e.altKey && e.shiftKey && e.code === "KeyL") {
      const block = getTargetBlocks()[0];
      if (!block) return;
      e.preventDefault();
      void copyBlockLink(block.id, toast);
    } else if (mod && e.shiftKey && e.code === "KeyM" && !readOnly) {
      const comments = (editor as any).comments;
      if (!comments) return;
      e.preventDefault();
      const selection = liveView(editor)?.state.selection;
      if (selection && !selection.empty) {
        comments.startPendingComment();
        return;
      }
      const block = getTargetBlocks()[0];
      openPanel("comments");
      requestComment({
        kind: "compose",
        pageId,
        blockId: block?.id ?? null,
        quote: block ? inlineToPlain(block.content) : "",
      });
    }
  };

  return (
    <EditorBoundary pageId={pageId}>
      <EaselEditorContext.Provider value={editorContext}>
        <div
          key={pageId}
          onClickCapture={(e) => onCommentClick.current(e)}
          className="easel-editor relative"
          data-font={font}
          data-small-text={smallText}
        >
          {status === "disconnected" ? (
            <div
              className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--bg-tooltip)] px-3 py-1.5 text-[13px] text-white/90 easel-fade-up"
              role="status"
            >
              <WifiOff size={14} className="shrink-0" />
              Offline. Your changes will sync when you reconnect.
            </div>
          ) : null}
          {readOnlyReason && status === "readonly" && !suggesting ? (
            <div
              className="mb-3 flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]"
              role="status"
            >
              <Lock size={14} className="shrink-0" />
              <span className="min-w-0 [text-wrap:pretty]">{readOnlyReason}</span>
            </div>
          ) : null}

          <ContextMenu
            onOpenChange={(open) => {
              if (!open) {
                contextBlockId.current = null;
                setSpellMenu(null);
              }
            }}
          >
            <ContextMenuTrigger
              asChild
              onContextMenuCapture={(e) => {
                const target = e.target as Element | null;
                contextBlockId.current =
                  target?.closest?.('[data-node-type="blockContainer"]')?.getAttribute("data-id") ??
                  null;
                setSpellMenu(spellMenuAt(liveView(editor), target));
              }}
            >
              <div>
                <BlockNoteView
                  editor={editor}
                  editable={!readOnly}
                  theme={theme === "system" ? undefined : theme}
                  slashMenu={false}
                  comments={false}
                  formattingToolbar={false}
                  sideMenu={false}
                  filePanel={false}
                  tableHandles={false}
                  className="easel-blocknote"
                  onKeyDownCapture={onShortcut}
                  onKeyDown={(e) => {
                    // ⌘K over selected words is the link field, as in Notion. The toolbar takes it
                    // but lets it carry on up, where it also opened Quick Find over the field.
                    const mod = e.metaKey || e.ctrlKey;
                    if (mod && e.key.toLowerCase() === "k" && e.defaultPrevented && inOwnDom(e))
                      e.stopPropagation();
                  }}
                >
                  <SideMenuController sideMenu={BlockSideMenu} />
                  {!readOnly ? <TableControls /> : null}
                  <FilePanelController filePanel={FilePanel} />
                  {!readOnly && !suggesting ? (
                    <FloatingComposerController floatingComposer={FloatingComposer} />
                  ) : null}
                  <SuggestionMenuController<(query: string) => Promise<SlashItem[]>>
                    triggerCharacter="/"
                    suggestionMenuComponent={SlashMenu}
                    getItems={async (query): Promise<SlashItem[]> => {
                      try {
                        return filterSlashItems(slashItems, query);
                      } catch {
                        return [];
                      }
                    }}
                  />
                  <SuggestionMenuController<(query: string) => Promise<MentionItem[]>>
                    triggerCharacter="@"
                    suggestionMenuComponent={MentionMenu}
                    getItems={async (query): Promise<MentionItem[]> => {
                      const items = await atMenuItems(editor, query, user.id, {
                        pageId,
                        awareness: provider?.awareness ?? null,
                      });
                      return needsReminderHint(query, items.length)
                        ? [{ title: REMINDER_HINT, kind: "reminder", hint: true, onItemClick() {} }]
                        : items;
                    }}
                  />
                  <SuggestionMenuController<(query: string) => Promise<EmojiItem[]>>
                    triggerCharacter=":"
                    minQueryLength={2}
                    suggestionMenuComponent={EmojiMenu}
                    onItemClick={(item) => item.onItemClick()}
                    getItems={async (query): Promise<EmojiItem[]> => emojiItems(editor, query)}
                  />
                  <SuggestionMenuController<(query: string) => Promise<MentionItem[]>>
                    triggerCharacter="[["
                    suggestionMenuComponent={MentionMenu}
                    getItems={async (query): Promise<MentionItem[]> =>
                      pageLinkItems(editor, query, { pageId })
                    }
                  />
                  <FormattingToolbarController
                    floatingOptions={toolbarFloatingOptions}
                    formattingToolbar={() => (
                      <FormattingToolbar>
                        <AskAiButton key="askAiButton" />
                        <EditImageButton key="editImageAiButton" />
                        <TurnIntoButton key="turnIntoButton" />
                        <FileCaptionButton key="fileCaptionButton" />
                        <FileOnlyReplaceButton key="fileReplaceButton" />
                        <CreateLinkButton key="createLinkButton" />
                        {!suggesting ? <AddCommentButton key="addCommentButton" /> : null}
                        <BasicTextStyleButton basicTextStyle="bold" key="boldStyleButton" />
                        <BasicTextStyleButton basicTextStyle="italic" key="italicStyleButton" />
                        <BasicTextStyleButton
                          basicTextStyle="underline"
                          key="underlineStyleButton"
                        />
                        <BasicTextStyleButton basicTextStyle="strike" key="strikeStyleButton" />
                        <BasicTextStyleButton basicTextStyle="code" key="codeStyleButton" />
                        <TextColorButton key="colorStyleButton" />
                        <AlignButton key="alignButton" />
                        <TableCellMergeButton key="tableCellMergeButton" />
                      </FormattingToolbar>
                    )}
                  />
                  <AiLayer
                    editor={editor}
                    pageId={pageId}
                    readOnly={readOnly}
                    dock={!!aiDock && status !== "disconnected"}
                  />
                  <SuggestLayer
                    editor={editor}
                    pageId={pageId}
                    userId={user.id}
                    session={session}
                    canResolve={editable}
                    locked={false}
                    renderBlocks={(blocks) => (
                      <ReadOnlyEditor content={blocks} font={font} smallText={smallText} />
                    )}
                    onStopSuggesting={onStopSuggesting}
                  />
                </BlockNoteView>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              {spellMenu && !readOnly ? (
                <>
                  <ContextMenuLabel>
                    {spellMenu.kind === "spelling"
                      ? `“${spellMenu.word}” may be misspelled`
                      : spellMenu.message}
                  </ContextMenuLabel>
                  {spellMenu.options.map((option) => (
                    <ContextMenuItem
                      key={`${option.label}-${option.text}`}
                      onSelect={() => spellMenu.apply(option)}
                    >
                      <span className="font-medium">
                        {option.text === "" ? "Remove" : option.label}
                      </span>
                    </ContextMenuItem>
                  ))}
                  {!spellMenu.options.length ? (
                    <ContextMenuItem disabled onSelect={() => {}}>
                      No suggestions
                    </ContextMenuItem>
                  ) : null}
                  <ContextMenuItem onSelect={() => spellMenu.ignore()}>Ignore</ContextMenuItem>
                  {spellMenu.kind === "spelling" ? (
                    <ContextMenuItem onSelect={() => spellMenu.addWord()}>
                      Add to dictionary
                    </ContextMenuItem>
                  ) : null}
                  <ContextMenuSeparator />
                </>
              ) : null}
              <ContextMenuItem
                icon={<Copy size={15} />}
                shortcut="Mod+C"
                onSelect={() => void doCopyBlocks(false)}
              >
                Copy
              </ContextMenuItem>
              {!readOnly ? (
                <>
                  <ContextMenuItem
                    icon={<Scissors size={15} />}
                    shortcut="Mod+X"
                    onSelect={() => void doCopyBlocks(true)}
                  >
                    Cut
                  </ContextMenuItem>
                  <ContextMenuItem
                    icon={<CopyPlus size={15} />}
                    shortcut="Mod+D"
                    onSelect={() => doDuplicateBlocks()}
                  >
                    Duplicate
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuSub>
                    <ContextMenuSubTrigger icon={<SquareSlash size={15} />}>
                      Turn into
                    </ContextMenuSubTrigger>
                    <ContextMenuSubContent>
                      {TURN_INTO.map(([label, type, props, TurnIcon]) => (
                        <ContextMenuItem
                          key={label}
                          icon={<TurnIcon size={15} />}
                          shortcut={turnIntoCombo(label, isMac)}
                          onSelect={() => doTurnInto(type, props)}
                        >
                          {label}
                        </ContextMenuItem>
                      ))}
                      {TURN_INTO_SPECIAL.map(([label, kind, TurnIcon]) => (
                        <ContextMenuItem
                          key={label}
                          icon={<TurnIcon size={15} />}
                          shortcut={turnIntoCombo(label, isMac)}
                          onSelect={() => {
                            const [first] = getTargetBlocks();
                            if (first && TEXT_TYPES.has(first.type))
                              void turnIntoSpecial(editor, first.id, kind, { pageId });
                          }}
                        >
                          {label}
                        </ContextMenuItem>
                      ))}
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                  {canTurnIntoDatabase(getTargetBlocks()) ? (
                    <ContextMenuItem
                      icon={<Database size={15} />}
                      onSelect={() =>
                        void turnIntoDatabase(editor, getTargetBlocks(), { pageId, toast })
                      }
                    >
                      Turn into database
                    </ContextMenuItem>
                  ) : null}
                  {(["in", "out"] as const).map((direction) => {
                    const ids = getTargetBlocks().map((b: any) => b.id);
                    if (!ids.length || !canIndentBlock(editor, ids[0], direction)) return null;
                    return (
                      <ContextMenuItem
                        key={direction}
                        icon={
                          direction === "in" ? (
                            <ArrowRightToLine size={15} />
                          ) : (
                            <ArrowLeftToLine size={15} />
                          )
                        }
                        shortcut={direction === "in" ? "Mod+]" : "Mod+["}
                        onSelect={() => indentBlocks(editor, ids, direction)}
                      >
                        {direction === "in" ? "Indent" : "Outdent"}
                      </ContextMenuItem>
                    );
                  })}
                  <BlockColorContextItem editor={editor} getTargets={getTargetBlocks} />
                  <ContextMenuSeparator />
                  {workspaceSpell ? (
                    <ContextMenuItem
                      icon={<Check size={15} />}
                      onSelect={() => setSpellcheckEnabled(!spellOn)}
                    >
                      {spellOn ? "Turn off spell check" : "Turn on spell check"}
                    </ContextMenuItem>
                  ) : null}
                  <ContextMenuItem
                    icon={<Trash2 size={15} />}
                    destructive
                    onSelect={() => doDeleteBlocks()}
                  >
                    Delete
                  </ContextMenuItem>
                </>
              ) : null}
            </ContextMenuContent>
          </ContextMenu>
          {pastedUrl ? (
            <PasteUrlMenu editor={editor} pasted={pastedUrl} onClose={closePasteMenu} />
          ) : null}
          {pastedTable ? (
            <PasteTableMenu
              editor={editor}
              pasted={pastedTable}
              pageId={pageId}
              toast={toast}
              onClose={closeTableMenu}
            />
          ) : null}
          <BlockMarqueeLayer editor={editor} />
        </div>
      </EaselEditorContext.Provider>
    </EditorBoundary>
  );
}

/** A file a table can be read from: CSV or TSV, by name or by type. */
const isDelimitedFile = (file: File) =>
  /\.(csv|tsv)$/i.test(file.name) || ["text/csv", "text/tab-separated-values"].includes(file.type);

class EditorBoundary extends Component<
  { children: React.ReactNode; pageId: string; fallback?: React.ReactNode },
  { crashed: boolean }
> {
  state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  componentDidCatch(e: unknown) {
    console.error("Editor crashed", e);
  }
  componentDidUpdate(prev: { pageId: string }) {
    if (prev.pageId !== this.props.pageId && this.state.crashed) this.setState({ crashed: false });
  }
  render() {
    if (!this.state.crashed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div
        className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-secondary)] p-4 text-[13px] text-[var(--text-secondary)]"
        role="alert"
      >
        <div className="mb-1 text-[14px] font-medium text-[var(--text-primary)]">
          The editor didn’t load
        </div>
        <div className="mb-3 [text-wrap:pretty]">
          This can happen after moving between pages quickly. Your content is safe.
        </div>
        <Button variant="outline" size="sm" onClick={() => this.setState({ crashed: false })}>
          Try again
        </Button>
      </div>
    );
  }
}

type ReadOnlyEditorProps = {
  content: any[];
  font?: "default" | "serif" | "mono";
  smallText?: boolean;
};

function blockLines(blocks: unknown, out: string[] = []): string[] {
  if (!Array.isArray(blocks)) return out;
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const { content, children } = block as { content?: any; children?: unknown };
    const line =
      content?.type === "tableContent"
        ? (content.rows ?? [])
            .map((row: any) =>
              (row?.cells ?? [])
                .map((cell: any) => inlineToPlain(Array.isArray(cell) ? cell : cell?.content))
                .join("  "),
            )
            .join("\n")
        : inlineToPlain(content);
    if (line) out.push(line);
    blockLines(children, out);
  }
  return out;
}

function PlainDocument({ content, font = "default", smallText = false }: ReadOnlyEditorProps) {
  const lines = blockLines(content);
  return (
    <div className="easel-editor" data-font={font} data-small-text={smallText}>
      <div className="flex flex-col gap-2 py-1 text-[var(--text-primary)]">
        {lines.map((line, index) => (
          <p key={`${index}-${line.slice(0, 16)}`} className="whitespace-pre-wrap">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

function ReadOnlyView({ content, font = "default", smallText = false }: ReadOnlyEditorProps) {
  const [safeContent] = useState(
    () => sanitizeBlocks(content) ?? [{ type: "paragraph", content: [] }],
  );
  const editor: any = useCreateBlockNote({
    schema: easelSchemaWithColumns,
    initialContent: safeContent,
    extensions: [codeHighlightExtension(), numberedIndexExtension()],
  });
  guardDetachedView(editor);
  if (!editor) {
    return (
      <div className="easel-editor" data-font={font} data-small-text={smallText}>
        <div className="flex flex-col gap-3 pt-2">
          <div className="easel-skeleton h-[20px] w-full" />
          <div className="easel-skeleton h-[20px] w-[85%]" />
        </div>
      </div>
    );
  }
  return (
    <div className="easel-editor" data-font={font} data-small-text={smallText}>
      <BlockNoteView editor={editor} editable={false} slashMenu={false} />
    </div>
  );
}

export function ReadOnlyEditor(props: ReadOnlyEditorProps) {
  return (
    <EditorBoundary pageId="readonly" fallback={<PlainDocument {...props} />}>
      <ReadOnlyView {...props} />
    </EditorBoundary>
  );
}
