"use client";

import { SideMenu, type SideMenuProps } from "@blocknote/react";
import { useLayoutEffect, useRef } from "react";
import { BlockHandleMenu } from "./block-menu";

/** How far below a block's top its first line may start and still be what the handles sit beside. */
const MAX_LEAD = 64;

/** The vertical centre of the row the handles belong beside: the first line of text, or the top row. */
function firstRowCentre(content: Element): number {
  const box = content.getBoundingClientRect();
  const fallback = box.top + Math.min(box.height, 24) / 2;

  const row = content.matches('[data-content-type="table"]') ? content.querySelector("tr") : null;
  const inline = row ?? content.querySelector(".bn-inline-content");
  if (!inline) return fallback;

  let line: DOMRect | undefined;
  if (!row) {
    const range = document.createRange();
    range.selectNodeContents(inline);
    line = Array.from(range.getClientRects()).find((rect) => rect.height > 0);
  }
  line ??= inline.getBoundingClientRect();
  if (!line.height) return fallback;

  // An empty line reports the whole element's box; a line is never taller than the text's.
  const lineHeight = Number.parseFloat(getComputedStyle(inline).lineHeight);
  const height = !row && lineHeight > 0 ? Math.min(line.height, lineHeight) : line.height;
  const centre = line.top + height / 2;
  return centre - box.top > MAX_LEAD ? fallback : centre;
}

/**
 * The "+" and drag handle, level with the block's first line.
 *
 * BlockNote centres them in a box whose height it assumes per block type, from the block's top
 * edge. Easel's headings are a different size and carry their spacing as a top margin, so the
 * handles landed up to 14px off the text. This measures the line instead.
 */
export function BlockSideMenu(props: SideMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const blockId = props.block.id;

  // No dependency list: BlockNote positions the floating parent after this mounts, and
  // re-renders the menu when it has.
  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    wrap.style.transform = "";
    const content = (wrap.closest(".bn-container") ?? wrap.ownerDocument).querySelector(
      `.bn-editor [data-node-type="blockContainer"][data-id="${CSS.escape(blockId)}"] .bn-block-content`,
    );
    if (!content) return;
    const own = wrap.getBoundingClientRect();
    const shift = Math.round(firstRowCentre(content) - (own.top + own.height / 2));
    if (shift) wrap.style.transform = `translateY(${shift}px)`;
  });

  return (
    <div ref={ref} className="easel-side-menu">
      <SideMenu {...props} dragHandleMenu={BlockHandleMenu as SideMenuProps["dragHandleMenu"]} />
    </div>
  );
}
