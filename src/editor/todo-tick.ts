"use client";

/**
 * Ticking a to-do wipes its tick in left to right, as the Checkbox primitive does (forms,
 * database cells); unticking is instant. BlockNote redraws the block when it is toggled, so the
 * new checkbox is found after the redraw and animated with the Web Animations API: no class or
 * attribute is written into the editor's DOM, which ProseMirror would read as an edit. A box that
 * is already ticked when it is drawn (page load, a collaborator's change) stays still.
 *
 * The :checked style in theme/notion.css draws the tick under a fill layer of zero width; this
 * runs that layer from full width to nothing, uncovering the tick from the left.
 */
let installed = false;

/** The two layers of the :checked background (fill, tick): fill covering, fill gone. */
const FILL_FULL = "100% 100%, 12px 12px";
const FILL_NONE = "0px 100%, 12px 12px";

const BLOCK = '[data-node-type="blockContainer"]';
const TICK_SELECTOR =
  '.bn-block-content[data-content-type="checkListItem"] > input[type="checkbox"]';

export function installTodoTick() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "change",
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.checked) return;
      if (!input.matches(`.easel-editor ${TICK_SELECTOR}`)) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const id = input.closest<HTMLElement>(BLOCK)?.dataset.id;
      const root = input.closest(".bn-editor");
      if (!id || !root) return;
      requestAnimationFrame(() => {
        const box = root.querySelector<HTMLInputElement>(
          `${BLOCK}[data-id="${CSS.escape(id)}"] > ${TICK_SELECTOR}`,
        );
        if (!box?.checked || typeof box.animate !== "function") return;
        const ease = getComputedStyle(document.documentElement).getPropertyValue("--ease-out");
        box.animate([{ backgroundSize: FILL_FULL }, { backgroundSize: FILL_NONE }], {
          duration: 140,
          easing: ease.trim() || "ease-out",
        });
      });
    },
    true,
  );
}
