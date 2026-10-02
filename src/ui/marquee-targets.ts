export type MarqueeBox = { left: number; top: number; right: number; bottom: number };

/**
 * Something on the page with its own drag-to-select, such as a database view.
 * The page editor's block marquee consults these so the two never draw at once:
 * it leaves drags a target claims alone, and when its rectangle covers nothing
 * but an inline database it hands the rectangle over so the rows get selected
 * instead of the whole block.
 */
export type MarqueeTarget = {
  element: HTMLElement;
  /** Whether a drag starting at this point belongs to the target rather than the editor. */
  claims: (point: { x: number; y: number }, target: Element) => boolean;
  /** Select what a rectangle drawn by someone else covers, in viewport coordinates. */
  preview: (rect: MarqueeBox, additive: boolean) => void;
  /** The handed-over drag ended; keep the selection. */
  commit: () => void;
  /** The rectangle moved on to other content; put the selection back. */
  cancel: () => void;
};

const targets = new Set<MarqueeTarget>();

export function registerMarqueeTarget(target: MarqueeTarget): () => void {
  targets.add(target);
  return () => {
    targets.delete(target);
  };
}

/** The target outside `container` that claims a drag starting here, if any. */
export function claimingTarget(
  point: { x: number; y: number },
  target: Element,
  container?: Element | null,
): MarqueeTarget | null {
  for (const candidate of targets)
    if (!container?.contains(candidate.element) && candidate.claims(point, target))
      return candidate;
  return null;
}

/** The target drawn inside `element` (an inline database block), if any. */
export function targetInside(element: Element): MarqueeTarget | null {
  for (const candidate of targets)
    if (candidate.element.isConnected && element.contains(candidate.element)) return candidate;
  return null;
}
