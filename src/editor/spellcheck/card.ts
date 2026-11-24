import type { EditorView } from "@tiptap/pm/view";
import type { FixOption, FoundIssue } from "./plugin";

const LABEL = { spelling: "Spelling", grammar: "Grammar", clarity: "Clarity" } as const;
/** appendChild for several nodes. Element.append is typed for Response in this project's lib set. */
function put(parent: Node, ...kids: (Node | string)[]) {
  for (const kid of kids)
    parent.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
}

const SHOW_MS = 160;
const HIDE_MS = 240;

type Handlers = {
  find(pos: number): FoundIssue | null;
  options(found: FoundIssue): FixOption[];
  apply(option: FixOption): void;
  ignore(found: FoundIssue): void;
  addWord(word: string): void;
};

/**
 * The card that opens when you hover an underline: what's wrong, the fixes, and a way to dismiss
 * it. Plain DOM on document.body rather than React, because it lives and dies with the editor
 * view and has to place itself against text that React doesn't render.
 */
export class SpellCard {
  private el: HTMLDivElement;
  private showTimer: ReturnType<typeof setTimeout> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private open: HTMLElement | null = null;

  constructor(
    private view: EditorView,
    private h: Handlers,
  ) {
    this.el = document.createElement("div");
    this.el.className = "easel-spell-card";
    this.el.setAttribute("role", "dialog");
    this.el.hidden = true;
    // Pressing in the card must not move the caret or blur the editor.
    this.el.addEventListener("mousedown", (e) => e.preventDefault());
    this.el.addEventListener("mouseenter", () => clearTimeout(this.hideTimer));
    this.el.addEventListener("mouseleave", () => this.later());
    document.body.appendChild(this.el);

    view.dom.addEventListener("mouseover", this.over);
    view.dom.addEventListener("mouseout", this.out);
    view.dom.addEventListener("click", this.click);
    view.dom.addEventListener("keydown", this.key);
    window.addEventListener("scroll", this.scrolled, true);
  }

  private target(e: Event): HTMLElement | null {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".easel-spell") : null;
    return el && this.view.dom.contains(el) ? el : null;
  }

  private over = (e: MouseEvent) => {
    const el = this.target(e);
    if (!el || e.buttons) return;
    clearTimeout(this.hideTimer);
    if (el === this.open && !this.el.hidden) return;
    clearTimeout(this.showTimer);
    this.showTimer = setTimeout(() => this.show(el), this.el.hidden ? SHOW_MS : 60);
  };

  private out = (e: MouseEvent) => {
    if (!this.target(e)) return;
    clearTimeout(this.showTimer);
    this.later();
  };

  // Touch has no hover, so a tap on an underline opens the card.
  private click = (e: MouseEvent) => {
    const el = this.target(e);
    if (el) this.show(el);
  };

  private key = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !this.el.hidden) this.hide(true);
  };

  private scrolled = (e: Event) => {
    if (e.target instanceof Node && this.el.contains(e.target)) return;
    this.hide(true);
  };

  private later() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(true), HIDE_MS);
  }

  hide(now = false) {
    clearTimeout(this.showTimer);
    clearTimeout(this.hideTimer);
    if (!now) return this.later();
    this.el.hidden = true;
    this.open = null;
  }

  private show(el: HTMLElement) {
    let pos: number;
    try {
      pos = this.view.posAtDOM(el, 0);
    } catch {
      return;
    }
    const found = this.h.find(pos);
    if (!found) return;
    this.render(found);
    this.open = el;
    this.el.hidden = false;
    this.place(el);
  }

  private render(found: FoundIssue) {
    const { issue } = found;
    const card = this.el;
    card.replaceChildren();
    card.dataset.kind = issue.kind;
    const original = this.view.state.doc.textBetween(found.from, found.to);

    const head = document.createElement("div");
    head.className = "easel-spell-head";
    const pill = document.createElement("span");
    pill.className = "easel-spell-pill";
    const dot = document.createElement("span");
    dot.className = "easel-spell-dot";
    put(pill, dot, LABEL[issue.kind]);
    put(head, pill);
    put(card, head);

    const note = document.createElement("div");
    note.className = "easel-spell-note";
    if (issue.kind === "spelling") {
      const word = document.createElement("strong");
      word.textContent = original;
      put(note, word, " isn’t in the dictionary.");
    } else {
      note.textContent = issue.message;
    }
    put(card, note);

    const options = this.h.options(found);
    const list = document.createElement("div");
    list.className = "easel-spell-options";
    if (options.length) {
      for (const option of options) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "easel-spell-option";
        const was = document.createElement("span");
        was.className = "easel-spell-was";
        was.textContent = this.view.state.doc.textBetween(option.from, option.to) || "\u00A0";
        const arrow = document.createElement("span");
        arrow.className = "easel-spell-arrow";
        arrow.textContent = "→";
        const now = document.createElement("span");
        now.className = "easel-spell-now";
        now.textContent = option.text === "" ? "Remove" : option.label;
        if (option.text === "") now.dataset.remove = "true";
        put(row, was, arrow, now);
        row.addEventListener("click", () => {
          this.hide(true);
          this.h.apply(option);
        });
        put(list, row);
      }
    } else {
      const none = document.createElement("div");
      none.className = "easel-spell-none";
      none.textContent = "No suggestions";
      put(list, none);
    }
    put(card, list);

    const foot = document.createElement("div");
    foot.className = "easel-spell-foot";
    const ignore = document.createElement("button");
    ignore.type = "button";
    ignore.textContent = "Ignore";
    ignore.addEventListener("click", () => {
      this.hide(true);
      this.h.ignore(found);
    });
    put(foot, ignore);
    if (issue.kind === "spelling" && issue.word) {
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = "Add to dictionary";
      add.addEventListener("click", () => {
        this.hide(true);
        this.h.addWord(issue.word as string);
      });
      put(foot, add);
    }
    put(card, foot);
  }

  private place(el: HTMLElement) {
    const rect = el.getBoundingClientRect();
    const card = this.el;
    const gap = 6;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + gap;
    const top = below + height > window.innerHeight - 8 ? rect.top - gap - height : below;
    card.dataset.side = top < rect.top ? "above" : "below";
    card.style.left = `${left}px`;
    card.style.top = `${Math.max(8, top)}px`;
  }

  destroy() {
    clearTimeout(this.showTimer);
    clearTimeout(this.hideTimer);
    this.view.dom.removeEventListener("mouseover", this.over);
    this.view.dom.removeEventListener("mouseout", this.out);
    this.view.dom.removeEventListener("click", this.click);
    this.view.dom.removeEventListener("keydown", this.key);
    window.removeEventListener("scroll", this.scrolled, true);
    this.el.remove();
  }
}
