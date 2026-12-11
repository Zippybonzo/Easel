"use client";

import { useAi } from "@/ai/context";
import { registerPageInserter } from "@/ai/page-insert";
import { scrollBehavior } from "@/lib/motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { markFreshBlock, useEaselEditorContext } from "../blocks/editor-context";
import { liveView } from "../live-view";
import { appendMarkdown } from "./apply";
import { type AiTarget, caretTarget, selectionTarget } from "./context";
import { type AiOpenRequest, aiController } from "./controller";
import { AiDock } from "./dock";
import { ImagePanel } from "./image-panel";
import { PendingOrphans } from "./orphans";
import { aiSessionOf, setAiSession } from "./plugin";
import { SuggestionsLayer } from "./suggestions";
import { WritingPanel, restoreSelection } from "./writing-panel";

/**
 * Everything AI inside a page body, mounted once per editor. Off (renders nothing, handles no
 * keys) unless this person can use AI here and the page can be edited, so with AI off the
 * editor is exactly what it was.
 */

type Session = {
  id: number;
  request: AiOpenRequest;
  host: HTMLElement;
  /** Where the panel hangs now: the last block AI wrote, else the original anchor. */
  anchorId: string;
  hideAnchor: boolean;
  highlight: { from: number; to: number } | null;
};

let nextId = 1;

function makeHost(): HTMLElement {
  const host = document.createElement("div");
  host.className = "ai-host";
  host.contentEditable = "false";
  // The editor's own shortcuts (⌘D, ⌘/, ⌘Z …) leave anything marked like this alone.
  host.setAttribute("data-inline-composer", "");
  return host;
}

function anchorOf(request: AiOpenRequest): { anchorId: string; hide: boolean } | null {
  if (request.mode === "image-edit") return { anchorId: request.blockId, hide: false };
  const target = request.target;
  if (target.kind === "caret") return { anchorId: target.blockId, hide: target.empty };
  const last = target.blockIds[target.blockIds.length - 1];
  return last ? { anchorId: last, hide: false } : null;
}

export function AiLayer({
  editor,
  pageId,
  readOnly,
  dock = false,
}: {
  editor: any;
  pageId: string;
  readOnly: boolean;
  /** The AI bar at the foot of the page: only for a page's own body, not a peek or a dialog. */
  dock?: boolean;
}) {
  const ai = useAi();
  const { awareness } = useEaselEditorContext();
  const writing = ai.can("writing") && !readOnly;
  const images = ai.can("images") && !readOnly;
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const close = useCallback(
    (restore: boolean) => {
      const current = sessionRef.current;
      sessionRef.current = null;
      setSession(null);
      const view = liveView(editor);
      if (view) setAiSession(view, null);
      if (restore && current && current.request.mode !== "image-edit")
        restoreSelection(editor, current.request.target);
    },
    [editor],
  );

  const open = useCallback(
    (request: AiOpenRequest) => {
      const view = liveView(editor);
      if (!view || !editor.isEditable) return;
      if (request.mode === "write" && !writing) return;
      if ((request.mode === "image" || request.mode === "image-edit") && !images) return;
      const anchor = anchorOf(request);
      if (!anchor) return;
      const target = request.mode === "image-edit" ? null : request.target;
      const session: Session = {
        id: nextId++,
        request,
        host: makeHost(),
        anchorId: anchor.anchorId,
        hideAnchor: anchor.hide,
        highlight: target?.kind === "selection" ? { from: target.from, to: target.to } : null,
      };
      sessionRef.current = session;
      setSession(session);
      setAiSession(view, {
        id: session.id,
        anchorId: session.anchorId,
        hideAnchor: session.hideAnchor,
        highlight: session.highlight,
        host: session.host,
      });
    },
    [editor, writing, images],
  );

  // "Add to page" from the agent panel: the answer goes in at the end as the person's own
  // blocks, comes into view with a brief wash, and can be taken back out from the toast.
  useEffect(() => {
    if (readOnly) return;
    return registerPageInserter(pageId, (markdown) => {
      const ids = appendMarkdown(editor, markdown);
      if (!ids.length) return null;
      requestAnimationFrame(() => {
        const els = ids
          .map((id) =>
            document.querySelector<HTMLElement>(
              `[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`,
            ),
          )
          .filter((el): el is HTMLElement => !!el);
        els[0]?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
        for (const el of els) el.classList.add("ai-inserted-flash");
        setTimeout(() => {
          for (const el of els) el.classList.remove("ai-inserted-flash");
        }, 1800);
      });
      return {
        count: ids.length,
        undo: () => {
          const present = ids.filter((id) => editor.getBlock(id));
          if (!present.length) return false;
          editor.removeBlocks(present);
          return true;
        },
      };
    });
  }, [editor, pageId, readOnly]);

  // Requests from the slash menu, the toolbar and blocks.
  useEffect(() => {
    if (!writing && !images) return;
    return aiController(editor).listen(open);
  }, [editor, open, writing, images]);

  // Space on an empty line and Mod+J.
  useEffect(() => {
    const controller = aiController(editor);
    if (!writing) {
      controller.keys = null;
      return;
    }
    controller.keys = {
      onSpace: () => {
        if (sessionRef.current) return false;
        const target = caretTarget(editor);
        if (!target?.empty) return false;
        open({ mode: "write", target });
        return true;
      },
      onAsk: () => {
        if (sessionRef.current) return false;
        const target: AiTarget | null = selectionTarget(editor);
        if (!target) return false;
        open({ mode: "write", target });
        return true;
      },
    };
    return () => {
      controller.keys = null;
    };
  }, [editor, writing, open]);

  // AI switched off, or the page locked, while something was open.
  useEffect(() => {
    if (session && session.request.mode === "write" && !writing) close(false);
    if (session && session.request.mode !== "write" && !images) close(false);
  }, [session, writing, images, close]);

  /** The panel moves under the newest block AI wrote (or back to where it started). */
  const moveAnchor = useCallback(
    (blockId: string | null) => {
      const current = sessionRef.current;
      const view = liveView(editor);
      if (!current || !view) return;
      const original = anchorOf(current.request);
      const anchorId = blockId ?? original?.anchorId ?? current.anchorId;
      const hideAnchor = blockId ? false : !!original?.hide;
      if (anchorId === current.anchorId && hideAnchor === current.hideAnchor) return;
      current.anchorId = anchorId;
      current.hideAnchor = hideAnchor;
      const highlight = aiSessionOf(view.state)?.highlight ?? current.highlight;
      setAiSession(view, {
        id: current.id,
        anchorId,
        hideAnchor,
        highlight,
        host: current.host,
      });
    },
    [editor],
  );

  // While a panel is open the formatting toolbar would sit on top of it: hide it.
  useEffect(() => {
    if (!session) return;
    document.documentElement.setAttribute("data-ai-session", "");
    return () => {
      document.documentElement.removeAttribute("data-ai-session");
    };
  }, [session]);

  // The block it all hangs off was deleted (by someone else, or by undo): let it go. Anything
  // AI had written stays pending, for anyone to keep or remove.
  useEffect(() => {
    if (!session) return;
    return editor.onChange?.(() => {
      const current = sessionRef.current;
      if (current && !editor.getBlock(current.anchorId)) close(false);
    });
  }, [editor, session, close]);

  useEffect(
    () => () => {
      const view = liveView(editor);
      if (view && sessionRef.current) setAiSession(view, null);
    },
    [editor],
  );

  const switchTo = useCallback(
    (to: "image" | "aiBlock") => {
      const current = sessionRef.current;
      if (!current || current.request.mode !== "write") return;
      const target = current.request.target;
      if (target.kind !== "caret") return;
      if (to === "image") {
        close(false);
        open({ mode: "image", target });
        return;
      }
      close(false);
      const id = crypto.randomUUID();
      markFreshBlock(id);
      const block = { id, type: "aiBlock", props: {} };
      const anchor = editor.getBlock(target.blockId);
      if (!anchor) return;
      if (target.empty) editor.replaceBlocks([anchor.id], [block]);
      else editor.insertBlocks([block], anchor.id, "after");
    },
    [editor, close, open],
  );

  const request = session?.request;
  return (
    <>
      {session && request?.mode === "write"
        ? createPortal(
            <WritingPanel
              key={session.id}
              editor={editor}
              pageId={pageId}
              target={request.target}
              initialRun={request.run}
              initialPrompt={request.prompt}
              onClose={close}
              onSwitch={switchTo}
              awareness={awareness ?? null}
              onAnchor={moveAnchor}
            />,
            session.host,
          )
        : null}
      {session && (request?.mode === "image" || request?.mode === "image-edit")
        ? createPortal(
            <ImagePanel
              key={session.id}
              editor={editor}
              pageId={pageId}
              request={request}
              onClose={close}
              awareness={awareness ?? null}
            />,
            session.host,
          )
        : null}
      {dock && writing ? <AiDock editor={editor} hidden={!!session} /> : null}
      <SuggestionsLayer editor={editor} pageId={pageId} readOnly={readOnly} />
      <PendingOrphans editor={editor} awareness={awareness ?? null} readOnly={readOnly} />
    </>
  );
}
