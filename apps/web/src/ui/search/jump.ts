export const blockHash = (blockId: string | null | undefined) =>
  blockId ? `#block-${blockId}` : "";

/**
 * Scrolls to a block of the page that is already open and flashes it, as the editor does for a
 * `#block-<id>` link when it mounts. Used when the quick switcher opens the page being viewed.
 */
export function flashBlock(blockId: string, frames = 30) {
  const find = (left: number) => {
    const el = document.querySelector(
      `[data-node-type="blockContainer"][data-id="${CSS.escape(blockId)}"]`,
    );
    if (!el) {
      if (left > 0) requestAnimationFrame(() => find(left - 1));
      return;
    }
    el.scrollIntoView({ block: "center" });
    el.classList.add("easel-block-flash");
    setTimeout(() => el.classList.remove("easel-block-flash"), 2000);
  };
  requestAnimationFrame(() => find(frames));
}
