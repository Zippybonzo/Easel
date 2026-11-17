"use client";

import { EaselEditorContext } from "@/editor/blocks/editor-context";
import { codeHighlightExtension } from "@/editor/code-highlight";
import { guardDetachedView } from "@/editor/live-view";
import { numberedIndexExtension } from "@/editor/numbered-index";
import { useTheme } from "@/ui/app/providers";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { useEffect, useMemo, useState } from "react";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/shadcn/style.css";
import type { ChangeKind, DiffBlock } from "./diff";
import { historySchema } from "./history-schema";

const SHADES: Record<ChangeKind, string> = {
  added: "var(--color-text-green)",
  removed: "var(--color-text-red)",
  changed: "var(--color-text-blue)",
};

/**
 * Change bars are keyed to block ids, so they follow the blocks BlockNote renders. They use
 * ::after because BlockNote draws list markers with ::before.
 */
export function changeStyles(changes: Record<string, ChangeKind>): string {
  const byKind: Record<ChangeKind, string[]> = { added: [], removed: [], changed: [] };
  for (const [id, kind] of Object.entries(changes))
    byKind[kind].push(
      `.easel-history-doc [data-node-type="blockContainer"][data-id="${CSS.escape(id)}"] > .bn-block-content`,
    );
  const rules: string[] = [];
  for (const kind of Object.keys(byKind) as ChangeKind[]) {
    const selectors = byKind[kind];
    if (!selectors.length) continue;
    rules.push(
      `${selectors.join(",")}{position:relative}`,
      `${selectors.map((s) => `${s}::after`).join(",")}{content:"";position:absolute;left:-14px;top:4px;bottom:4px;width:3px;border-radius:2px;background:${SHADES[kind]};pointer-events:none}`,
    );
    if (kind === "removed")
      rules.push(
        `${selectors.map((s) => `${s}:not(:has(.bn-inline-content))`).join(",")}{opacity:.5}`,
      );
  }
  return rules.join("\n");
}

export default function VersionDocument({
  blocks,
  changes,
  pageId,
  userId,
  font,
  smallText,
  onReady,
}: {
  blocks: DiffBlock[];
  changes?: Record<string, ChangeKind> | null;
  pageId: string;
  userId: string | null;
  font: "default" | "serif" | "mono";
  smallText: boolean;
  onReady?: () => void;
}) {
  const { theme } = useTheme();
  const [initialContent] = useState(() =>
    blocks.length ? blocks : [{ type: "paragraph", content: [] }],
  );
  const editor = useCreateBlockNote({
    schema: historySchema,
    initialContent: initialContent as any,
    extensions: [codeHighlightExtension(), numberedIndexExtension()],
  });
  guardDetachedView(editor);
  const context = useMemo(() => ({ pageId, teamspaceId: null, userId }), [pageId, userId]);
  const css = useMemo(() => (changes ? changeStyles(changes) : ""), [changes]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => onReady?.());
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  return (
    <EaselEditorContext.Provider value={context}>
      <div
        className="easel-editor easel-history-doc relative"
        data-font={font}
        data-small-text={smallText}
      >
        {css ? <style>{css}</style> : null}
        <BlockNoteView
          editor={editor}
          editable={false}
          theme={theme === "system" ? undefined : theme}
          slashMenu={false}
          sideMenu={false}
          formattingToolbar={false}
          linkToolbar={false}
          filePanel={false}
          tableHandles={false}
          emojiPicker={false}
          comments={false}
          className="easel-blocknote"
        />
      </div>
    </EaselEditorContext.Provider>
  );
}
