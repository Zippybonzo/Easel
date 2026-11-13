export type Box = { left: number; top: number; right: number; bottom: number };

const GAP = 10;
const EDGE = 8;

/**
 * Where ⌘/ should open the block menu so it sits beside the block instead of over it.
 *
 * The menu opens at a point and flips itself when it would leave the screen. This picks the point:
 * left of the block when there is room, else right of the block's text, else just below it, else
 * just above it (the menu flips upward from a point near the bottom), else over the block's
 * top-left, the only place left on a tiny screen.
 *
 * `text` is the box the block's text actually fills, so a short line leaves room on its right.
 */
export function blockMenuAnchor(
  block: Box,
  text: Box | null,
  viewport: { width: number; height: number; left?: number },
  menu = { width: 240, height: 360 },
): { x: number; y: number } {
  const height = Math.min(menu.height, viewport.height * 0.7);
  const top = Math.min(Math.max(block.top, EDGE), viewport.height - EDGE - 40);
  // `left` is where the page's own area starts, so the menu never lands on the sidebar.
  const leftX = block.left - GAP - menu.width;
  if (leftX >= (viewport.left ?? 0) + EDGE && top + height <= viewport.height)
    return { x: leftX, y: top };

  const rightX = Math.min(text?.right ?? block.right, block.right) + GAP;
  if (rightX + menu.width <= viewport.width - EDGE && top + height <= viewport.height) {
    return { x: rightX, y: top };
  }

  const x = Math.min(Math.max(block.left, EDGE), viewport.width - EDGE - menu.width);
  if (block.bottom + GAP + height <= viewport.height) return { x, y: block.bottom + 4 };
  if (block.top - GAP - height >= 0) return { x, y: block.top - 4 };
  return { x, y: top };
}

/** The smallest box holding every box, or null for none. */
export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  return boxes.reduce((all, box) => ({
    left: Math.min(all.left, box.left),
    top: Math.min(all.top, box.top),
    right: Math.max(all.right, box.right),
    bottom: Math.max(all.bottom, box.bottom),
  }));
}
