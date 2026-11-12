"use client";

import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { startDrag } from "./block-chrome";
import { useEaselEditorContext } from "./editor-context";

export const WHITEBOARD_MIN_HEIGHT = 240;
export const WHITEBOARD_MAX_HEIGHT = 1600;
export const WHITEBOARD_DEFAULT_HEIGHT = 480;

export const clampWhiteboardHeight = (height: number): number =>
  Math.round(
    Math.max(
      WHITEBOARD_MIN_HEIGHT,
      Math.min(WHITEBOARD_MAX_HEIGHT, Number(height) || WHITEBOARD_DEFAULT_HEIGHT),
    ),
  );

/** Wireframe stand-in while the canvas chunk loads. */
function WhiteboardPlaceholder() {
  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)]"
      aria-busy="true"
      aria-label="Loading whiteboard"
    >
      <div className="absolute left-1/2 top-2 flex -translate-x-1/2 gap-0.5 rounded-[12px] p-1 shadow-[var(--shadow-popover)]">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="easel-skeleton h-7 w-7 rounded-[8px]" />
        ))}
      </div>
      <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[var(--text-tertiary)]">
        Loading whiteboard…
      </div>
    </div>
  );
}

// The canvas, geometry and toolbar only download for pages that have a whiteboard.
const WhiteboardCanvas = dynamic(
  () => import("./whiteboard-canvas").then((m) => m.WhiteboardCanvas),
  {
    ssr: false,
    loading: () => <WhiteboardPlaceholder />,
  },
);

function WhiteboardView({ block, editor }: { block: any; editor: any }) {
  const { doc, awareness } = useEaselEditorContext();
  const [live, setLive] = useState<number | null>(null);
  const height = live ?? clampWhiteboardHeight(block.props.height);
  const editable = editor.isEditable;

  const save = (next: number) => editor.updateBlock(block.id, { props: { height: next } });

  const resize = (event: React.PointerEvent) => {
    const start = height;
    startDrag(
      event,
      (_dx, dy) => setLive(clampWhiteboardHeight(start + dy)),
      (_dx, dy) => {
        setLive(null);
        save(clampWhiteboardHeight(start + dy));
      },
    );
  };

  return (
    <div
      contentEditable={false}
      suppressContentEditableWarning
      className="easel-whiteboard relative my-1 w-full"
      data-resizing={live !== null || undefined}
      style={{ height }}
    >
      <WhiteboardCanvas
        blockId={block.id}
        doc={doc ?? null}
        awareness={awareness ?? null}
        editable={editable}
        canWrite={() => editor.isEditable}
      />
      {editable ? (
        <div
          className="easel-resize-y"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize whiteboard height"
          aria-valuemin={WHITEBOARD_MIN_HEIGHT}
          aria-valuemax={WHITEBOARD_MAX_HEIGHT}
          aria-valuenow={height}
          tabIndex={0}
          onPointerDown={resize}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 120 : 40;
            save(clampWhiteboardHeight(height + (event.key === "ArrowDown" ? step : -step)));
          }}
        />
      ) : null}
    </div>
  );
}

export const Whiteboard = createReactBlockSpec(
  {
    type: "whiteboard",
    propSchema: { ...defaultProps, height: { default: WHITEBOARD_DEFAULT_HEIGHT } },
    content: "none",
  },
  {
    // Not selectable: ProseMirror then ignores every event inside the board (see
    // BlockNote's stopEvent), so drawing never moves the text selection or types.
    meta: { selectable: false },
    render: ({ block, editor }) => <WhiteboardView block={block} editor={editor} />,
    toExternalHTML: () => <p>Whiteboard</p>,
  },
);
