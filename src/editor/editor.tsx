"use client";

import { useCreateBlockNote } from "@blocknote/react";
import {
  BasicTextStyleButton,
  BlockTypeSelect,
  ColorStyleButton,
  CreateLinkButton,
  type DefaultReactSuggestionItem,
  FileCaptionButton,
  FileReplaceButton,
  FormattingToolbar,
  FormattingToolbarController,
  NestBlockButton,
  SuggestionMenuController,
  TextAlignButton,
  UnnestBlockButton,
  getDefaultReactSlashMenuItems,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { Copy, Scissors, SquareSlash, Trash2, WifiOff } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useState } from "react";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/shadcn/style.css";
import { apiGet } from "@/lib/fetcher";
import { uploadFile } from "@/lib/upload";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { type ConnectionStatus, EaselProvider } from "./collab/provider";
import { EaselThreadStore } from "./comments-store";
import { easelSchemaWithColumns, multiColumnDropCursor } from "./schema";
import { buildSlashItems, filterSlashItems } from "./slash-menu";

function sanitizeBlocks(input: unknown): any[] | undefined {
  if (!Array.isArray(input) || !input.length) return undefined;
  const out: any[] = [];
  for (const b of input) {
    if (!b || typeof b !== "object" || typeof (b as any).type !== "string") continue;
    out.push(b);
  }
  return out.length ? out : undefined;
}

export type EditorUser = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string | null;
};

export function PageEditor({
  pageId,
  user,
  initialContent,
  editable,
  font = "default",
  smallText = false,
  teamspaceId = null,
  onReady,
}: {
  pageId: string;
  user: EditorUser;
  initialContent?: any[];
  editable: boolean;
  font?: "default" | "serif" | "mono";
  smallText?: boolean;
  teamspaceId?: string | null;
  onReady?: (editor: any) => void;
}) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [readOnlyReason, setReadOnlyReason] = useState<string | null>(null);

  const provider = useMemo(() => new EaselProvider(pageId), [pageId]);
  const threadStore = useMemo(() => new EaselThreadStore(pageId, user.id), [pageId, user.id]);
  const fragment = useMemo(() => provider.doc.getXmlFragment("document"), [provider]);

  useEffect(() => {
    provider.setUser({
      id: user.id,
      name: user.name,
      color: user.color,
      avatarUrl: user.avatarUrl,
    });
    const off = provider.onStatus((s, reason) => {
      setStatus(s);
      if (s === "readonly") setReadOnlyReason(reason ?? "You have view-only access");
    });
    const offCustom = provider.onCustom((event) => {
      if (event === "comments_changed") window.dispatchEvent(new Event("easel:comments-changed"));
      if (event === "document_replaced") location.reload();
    });
    return () => {
      off();
      offCustom();
      try {
        provider.destroy();
      } catch {}
    };
  }, [provider, user.avatarUrl, user.color, user.id, user.name]);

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

  const effectiveInitialContent = useMemo(() => {
    try {
      if (fragment.length !== 0) return undefined;
      return sanitizeBlocks(initialContent);
    } catch {
      return sanitizeBlocks(initialContent);
    }
  }, [fragment, initialContent]);

  const editor = useCreateBlockNote(
    {
      schema: easelSchemaWithColumns,
      dropCursor: multiColumnDropCursor,
      initialContent: effectiveInitialContent,
      collaboration: {
        provider: provider as any,
        fragment,
        user: { name: user.name, color: user.color },
        showCursorLabels: "activity",
      },
      comments: { threadStore: threadStore as any },
      resolveUsers,
      uploadFile: async (file: File) => {
        const fileId = await uploadFile(file, { teamspaceId });
        return `/api/files/${fileId}`;
      },
      trailingBlock: true,
      animations: false,
    },
    [pageId],
  );

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(false);
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, [pageId]);

  useEffect(() => {
    if (editor) onReady?.(editor);
  }, [editor, onReady]);

  const slashItems = useMemo(
    () => (editor ? buildSlashItems(editor, { pageId, teamspaceId }) : []),
    [editor, pageId, teamspaceId],
  );

  const readOnly = !editable || status === "readonly";

  if (!editor || !mounted) {
    return (
      <div className="easel-editor relative" data-font={font} data-small-text={smallText}>
        <div className="flex flex-col gap-3 pt-2">
          <div className="easel-skeleton h-[20px] w-full" />
          <div className="easel-skeleton h-[20px] w-[92%]" />
          <div className="easel-skeleton h-[20px] w-[70%]" />
        </div>
      </div>
    );
  }

  const getTargetBlocks = (): any[] => {
    const sel = editor.getSelection() as any;
    if (sel?.blocks?.length) return sel.blocks;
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
    for (const b of blocks) {
      const copy = JSON.parse(JSON.stringify(b)) as Record<string, unknown>;
      const { id: _droppedId, ...rest } = copy;
      void _droppedId;
      editor.insertBlocks([rest], b.id ?? b, "after");
    }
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

  return (
    <EditorBoundary pageId={pageId} initialContent={initialContent}>
      <div
        key={pageId}
        className="easel-editor relative"
        data-font={font}
        data-small-text={smallText}
      >
        {status === "disconnected" ? (
          <div
            className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#2f3437] px-3 py-1.5 text-[13px] text-white/90 easel-fade-up"
            role="status"
          >
            <WifiOff size={14} />
            Offline — changes will sync when reconnected
          </div>
        ) : null}
        {readOnlyReason && status === "readonly" ? (
          <div className="mb-3 rounded-[4px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
            {readOnlyReason}
          </div>
        ) : null}

        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div>
              <BlockNoteView
                editor={editor}
                editable={!readOnly}
                theme={undefined}
                slashMenu={false}
                formattingToolbar={false}
                className="easel-blocknote"
              >
                <SuggestionMenuController
                  triggerCharacter="/"
                  getItems={async (query): Promise<DefaultReactSuggestionItem[]> => {
                    try {
                      const defaults = getDefaultReactSlashMenuItems(editor);
                      return filterSlashItems(
                        [
                          ...slashItems,
                          ...defaults.map((item) => ({
                            ...item,
                            group: item.group ?? "Basic blocks",
                          })),
                        ] as any,
                        query,
                      ) as unknown as DefaultReactSuggestionItem[];
                    } catch {
                      return [];
                    }
                  }}
                />
                <SuggestionMenuController
                  triggerCharacter="@"
                  getItems={async (query): Promise<DefaultReactSuggestionItem[]> => {
                    const res = await apiGet<{
                      users: { id: string; name: string; avatarUrl: string | null }[];
                    }>(`/api/members?q=${encodeURIComponent(query)}`);
                    return res.users.map((u) => ({
                      title: u.name,
                      onItemClick: () => {
                        editor.insertInlineContent([
                          {
                            type: "mention",
                            props: {
                              kind: "user",
                              id: u.id,
                              label: u.name,
                              date: "",
                              reminder: "",
                            },
                          },
                          " ",
                        ]);
                      },
                    }));
                  }}
                />
                <SuggestionMenuController
                  triggerCharacter="["
                  getItems={async (query): Promise<DefaultReactSuggestionItem[]> => {
                    if (!query) return [];
                    const res = await apiGet<{ hits: { pageId: string; title: string }[] }>(
                      `/api/search?q=${encodeURIComponent(query)}&limit=10&titleOnly=1`,
                    );
                    return res.hits.map((hit) => ({
                      title: hit.title,
                      onItemClick: () => {
                        editor.insertInlineContent([
                          {
                            type: "mention",
                            props: {
                              kind: "page",
                              id: hit.pageId,
                              label: hit.title,
                              date: "",
                              reminder: "",
                            },
                          },
                          " ",
                        ]);
                      },
                    }));
                  }}
                />
                <FormattingToolbarController
                  formattingToolbar={() => (
                    <FormattingToolbar>
                      <BlockTypeSelect key="blockTypeSelect" />
                      <FileCaptionButton key="fileCaptionButton" />
                      <FileReplaceButton key="fileReplaceButton" />
                      <BasicTextStyleButton basicTextStyle="bold" key="boldStyleButton" />
                      <BasicTextStyleButton basicTextStyle="italic" key="italicStyleButton" />
                      <BasicTextStyleButton basicTextStyle="underline" key="underlineStyleButton" />
                      <BasicTextStyleButton basicTextStyle="strike" key="strikeStyleButton" />
                      <BasicTextStyleButton basicTextStyle="code" key="codeStyleButton" />
                      <TextAlignButton textAlignment="left" key="textAlignLeftButton" />
                      <TextAlignButton textAlignment="center" key="textAlignCenterButton" />
                      <TextAlignButton textAlignment="right" key="textAlignRightButton" />
                      <ColorStyleButton key="colorStyleButton" />
                      <NestBlockButton key="nestBlockButton" />
                      <UnnestBlockButton key="unnestBlockButton" />
                      <CreateLinkButton key="createLinkButton" />
                    </FormattingToolbar>
                  )}
                />
              </BlockNoteView>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem icon={<Copy size={15} />} onSelect={() => void doCopyBlocks(false)}>
              Copy
            </ContextMenuItem>
            {!readOnly ? (
              <>
                <ContextMenuItem
                  icon={<Scissors size={15} />}
                  onSelect={() => void doCopyBlocks(true)}
                >
                  Cut
                </ContextMenuItem>
                <ContextMenuItem icon={<Copy size={15} />} onSelect={() => doDuplicateBlocks()}>
                  Duplicate
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger icon={<SquareSlash size={15} />}>
                    Turn into
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    <ContextMenuItem onSelect={() => doTurnInto("paragraph", {})}>
                      Text
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("heading", { level: 1 })}>
                      Heading 1
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("heading", { level: 2 })}>
                      Heading 2
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("heading", { level: 3 })}>
                      Heading 3
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("bulletListItem", {})}>
                      Bulleted list
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("numberedListItem", {})}>
                      Numbered list
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("checkListItem", {})}>
                      To-do list
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("quote", {})}>
                      Quote
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => doTurnInto("codeBlock", {})}>
                      Code
                    </ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuSeparator />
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
      </div>
    </EditorBoundary>
  );
}

class EditorBoundary extends Component<
  { children: React.ReactNode; pageId: string; initialContent?: any[] },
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
    return (
      <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-hover)] p-4 text-[13px] text-[var(--text-secondary)]">
        <div className="mb-2 font-medium text-[var(--text-primary)]">Editor failed to load</div>
        <div className="mb-3">This can happen after a fast navigation. Your content is safe.</div>
        <button
          type="button"
          className="rounded-[4px] bg-[var(--bg-primary)] px-2.5 py-1.5 text-[13px] font-medium shadow-sm ring-1 ring-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          onClick={() => this.setState({ crashed: false })}
        >
          Retry
        </button>
      </div>
    );
  }
}

export function ReadOnlyEditor({
  content,
  font = "default",
  smallText = false,
}: {
  content: any[];
  font?: "default" | "serif" | "mono";
  smallText?: boolean;
}) {
  const safeContent = sanitizeBlocks(content) ?? [{ type: "paragraph", content: [] }];
  const editor: any = useCreateBlockNote({
    schema: easelSchemaWithColumns,
    initialContent: safeContent,
  });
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
    <EditorBoundary pageId="readonly" initialContent={safeContent}>
      <div className="easel-editor" data-font={font} data-small-text={smallText}>
        <BlockNoteView editor={editor} editable={false} slashMenu={false} />
      </div>
    </EditorBoundary>
  );
}
