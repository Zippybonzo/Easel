import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { SpellCard } from "./card";
import { addToDictionary, checkSpelling, loadDictionary, onDictionaryChange } from "./dictionary";
import { type TextIssue, checkWriting } from "./rules";

/**
 * Spelling, grammar and clarity, drawn as quiet underlines in the page. Nothing here touches the
 * document until someone picks a fix from the hover card, and then it's one ordinary edit (so it
 * undoes, syncs and shows in history like typing would).
 *
 *   spelling: red     grammar: amber     clarity: blue
 *
 * Checking is per block and cached on the block's node, so typing re-checks the block being
 * typed in and nothing else. A word still being typed is left alone until the caret moves on.
 */

const ENABLED_KEY = "easel-spellcheck";
const IDLE_MS = 350;

export type PageIssue = TextIssue & {
  suggest?: () => string[];
  word?: string;
};

type SpellState = { decorations: DecorationSet; flash: DecorationSet };
export const spellcheckKey = new PluginKey<SpellState>("easel-spellcheck");
const flashKey = new PluginKey("easel-spellcheck-flash");

const listeners = new Set<() => void>();

/** Whether the workspace allows spell check at all (a General setting that admins control). */
let workspaceAllows = true;

export function setWorkspaceSpellcheck(on: boolean) {
  if (workspaceAllows === on) return;
  workspaceAllows = on;
  for (const fn of listeners) fn();
}

export const workspaceSpellcheck = () => workspaceAllows;

/** This person's own switch, from the right-click menu. Kept per browser. */
export function personalSpellcheck(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Both have to be on: the workspace allows it and this person hasn't turned it off. */
export const spellcheckEnabled = () => workspaceAllows && personalSpellcheck();

export function setSpellcheckEnabled(on: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, on ? "on" : "off");
  } catch {
    // Without storage the choice lasts until the next reload.
  }
  for (const fn of listeners) fn();
}

export function onSpellcheckToggle(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The text of a block as the checker sees it: same length, with code, links and chips blanked. */
function checkText(block: PMNode): string {
  let text = "";
  block.forEach((child) => {
    if (child.isText) {
      const skip = child.marks.some((m) => m.type.name === "code" || m.type.name === "link");
      text += skip ? " ".repeat(child.nodeSize) : (child.text ?? "");
    } else {
      text += child.type.name === "hardBreak" ? "\n" : " ".repeat(child.nodeSize);
    }
  });
  return text;
}

function checkable(node: PMNode): boolean {
  return node.isTextblock && !node.type.spec.code && node.type.name !== "codeBlock";
}

type Cached = { generation: number; issues: PageIssue[] };

export function spellcheckExtension() {
  return (_editor: any) =>
    createBlockNoteExtension({
      key: "easel-spellcheck",
      plugins: [spellcheckPlugin()],
    });
}

function spellcheckPlugin() {
  let generation = 0;
  const cache = new WeakMap<PMNode, Cached>();

  const issuesFor = async (block: PMNode): Promise<PageIssue[]> => {
    const hit = cache.get(block);
    if (hit && hit.generation === generation) return hit.issues;
    const text = checkText(block);
    const issues: PageIssue[] = [...checkWriting(text)];
    const speller = await loadDictionary();
    if (speller) issues.push(...checkSpelling(speller, text));
    issues.sort((a, b) => a.from - b.from);
    cache.set(block, { generation, issues });
    return issues;
  };

  return new Plugin<SpellState>({
    key: spellcheckKey,
    state: {
      init: () => ({ decorations: DecorationSet.empty, flash: DecorationSet.empty }),
      apply(tr, value) {
        const next = tr.getMeta(spellcheckKey) as DecorationSet | undefined;
        const flash = tr.getMeta(flashKey) as { from: number; to: number } | null | undefined;
        let { decorations, flash: glow } = value;
        // Until the next pass, underlines ride along with the text they're on.
        if (tr.docChanged) {
          decorations = decorations.map(tr.mapping, tr.doc);
          glow = glow.map(tr.mapping, tr.doc);
        }
        if (next) decorations = next;
        if (flash === null) glow = DecorationSet.empty;
        else if (flash)
          glow = DecorationSet.create(tr.doc, [
            Decoration.inline(flash.from, flash.to, { class: "easel-spell-fixed" }),
          ]);
        return decorations === value.decorations && glow === value.flash
          ? value
          : { decorations, flash: glow };
      },
    },
    props: {
      decorations: (state) => {
        const s = spellcheckKey.getState(state);
        if (!s) return undefined;
        const glow = s.flash.find();
        return glow.length ? s.decorations.add(state.doc, glow) : s.decorations;
      },
      // The browser's own squiggles would sit under ours. This replaces them.
      attributes: () => ({ spellcheck: "false" }),
    },
    view(view) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let run = 0;
      let destroyed = false;
      const card = new SpellCard(view, {
        find: (pos) => findIssue(view.state, pos),
        options: (found) => fixOptions(found),
        apply: (option) => applyFix(view, option),
        ignore: (found) => ignoreIssue(view, found),
        addWord: (word) => addToDictionary(word),
      });

      // Right-clicking an underline puts its fixes in the page's own context menu, and the
      // caret lands in the word, so the underline is kept for as long as that menu is up.
      const onContext = () => {
        holdUntil = Date.now() + 10000;
        card.hide(true);
      };
      view.dom.addEventListener("contextmenu", onContext, true);

      const clear = () => {
        card.hide(true);
        const current = spellcheckKey.getState(view.state)?.decorations;
        if (current && current !== DecorationSet.empty)
          view.dispatch(view.state.tr.setMeta(spellcheckKey, DecorationSet.empty));
      };

      const pass = async () => {
        if (destroyed) return;
        if (!spellcheckEnabled() || !view.editable) return clear();
        const mine = ++run;
        const { doc, selection } = view.state;
        const blocks: { node: PMNode; start: number }[] = [];
        doc.descendants((node, pos) => {
          if (checkable(node)) blocks.push({ node, start: pos + 1 });
          return !node.isTextblock;
        });
        const decorations: Decoration[] = [];
        const caret =
          selection.empty && view.hasFocus() && Date.now() > holdUntil ? selection.head : -1;
        let fresh = 0;
        for (const { node, start } of blocks) {
          const known = cache.get(node);
          // A long page is checked in slices so typing never waits on a first pass.
          if (!(known && known.generation === generation) && ++fresh % 40 === 0)
            await new Promise((r) => setTimeout(r, 0));
          const issues = await issuesFor(node);
          if (destroyed || mine !== run) return;
          for (const issue of issues) {
            const from = start + issue.from;
            const to = start + issue.to;
            // The word under the caret is probably half typed.
            if (issue.kind === "spelling" && caret >= from && caret <= to) continue;
            if (ignored.has(`${issue.kind}:${doc.textBetween(from, to)}`)) continue;
            decorations.push(
              Decoration.inline(
                from,
                to,
                { class: `easel-spell easel-spell-${issue.kind}`, "data-spell": issue.kind },
                { issue },
              ),
            );
          }
        }
        if (destroyed || mine !== run) return;
        view.dispatch(
          view.state.tr
            .setMeta(spellcheckKey, DecorationSet.create(view.state.doc, decorations))
            .setMeta("addToHistory", false),
        );
      };

      const schedule = (delay = IDLE_MS) => {
        clearTimeout(timer);
        timer = setTimeout(() => void pass(), delay);
      };

      const bump = () => {
        generation++;
        schedule(0);
      };
      const offDictionary = onDictionaryChange(bump);
      const offToggle = onSpellcheckToggle(bump);
      // The first look at a page waits for the dictionary rather than flashing grammar first.
      void loadDictionary().then(() => schedule(0));

      let lastCaret = view.state.selection.head;
      return {
        update(v, prev) {
          if (v.state.doc !== prev.doc) {
            card.hide(true);
            schedule();
          } else if (v.state.selection.head !== lastCaret) {
            schedule(IDLE_MS);
          }
          lastCaret = v.state.selection.head;
        },
        destroy() {
          destroyed = true;
          clearTimeout(timer);
          offDictionary();
          offToggle();
          view.dom.removeEventListener("contextmenu", onContext, true);
          card.destroy();
        },
      };
    },
  });
}

/** Issues someone chose to dismiss: kept for this session, per word. */
const ignored = new Set<string>();
let holdUntil = 0;

/**
 * What the page's context menu offers for the underline under a right-click, or null when the
 * click wasn't on one. The editor renders these as ordinary menu items.
 */
export type SpellMenu = {
  kind: PageIssue["kind"];
  message: string;
  word: string;
  options: FixOption[];
  apply(option: FixOption): void;
  ignore(): void;
  addWord(): void;
};

export function spellMenuAt(view: EditorView | null, target: Element | null): SpellMenu | null {
  const el = target?.closest<HTMLElement>(".easel-spell");
  if (!view || !el || !view.dom.contains(el)) return null;
  let found: FoundIssue | null;
  try {
    found = findIssue(view.state, view.posAtDOM(el, 0));
  } catch {
    return null;
  }
  if (!found) return null;
  const hit = found;
  return {
    kind: hit.issue.kind,
    message: hit.issue.message,
    word: view.state.doc.textBetween(hit.from, hit.to),
    options: fixOptions(hit),
    apply: (option) => applyFix(view, option),
    ignore: () => ignoreIssue(view, hit),
    addWord: () => addToDictionary(hit.issue.word ?? view.state.doc.textBetween(hit.from, hit.to)),
  };
}

export type FoundIssue = { from: number; to: number; issue: PageIssue };
export type FixOption = { label: string; from: number; to: number; text: string };

function findIssue(state: EditorState, pos: number): FoundIssue | null {
  const set = spellcheckKey.getState(state)?.decorations;
  const hit = set
    ?.find(pos, pos + 1)
    .find((d) => d.from <= pos && d.to > pos && (d as any).spec?.issue);
  if (!hit) return null;
  return { from: hit.from, to: hit.to, issue: (hit as any).spec.issue as PageIssue };
}

/** What the card offers for an issue, as ranges in the page. */
function fixOptions(found: FoundIssue): FixOption[] {
  const { issue } = found;
  if (issue.suggest)
    return issue.suggest().map((text) => ({ label: text, from: found.from, to: found.to, text }));
  // Fix ranges are offsets into the block's text; the underline may have moved since, so
  // they're placed relative to where the underline is now.
  return issue.fixes.map((fix) => ({
    label: fix.label,
    from: found.from + (fix.from - issue.from),
    to: found.from + (fix.to - issue.from),
    text: fix.text,
  }));
}

function applyFix(view: EditorView, option: FixOption) {
  const tr = view.state.tr.insertText(option.text, option.from, option.to);
  // The corrected words glow for a moment, so the eye finds what just changed.
  if (option.text)
    tr.setMeta(flashKey, { from: option.from, to: option.from + option.text.length });
  view.dispatch(tr.scrollIntoView());
  view.focus();
  if (!option.text) return;
  setTimeout(() => {
    if (!view.isDestroyed)
      view.dispatch(view.state.tr.setMeta(flashKey, null).setMeta("addToHistory", false));
  }, 1100);
}

function ignoreIssue(view: EditorView, found: FoundIssue) {
  ignored.add(`${found.issue.kind}:${view.state.doc.textBetween(found.from, found.to)}`);
  // The next pass leaves it out; drop the one underline straight away.
  const set = spellcheckKey.getState(view.state)?.decorations;
  const left = set?.find().filter((d) => d.from !== found.from || d.to !== found.to) ?? [];
  view.dispatch(
    view.state.tr
      .setMeta(spellcheckKey, DecorationSet.create(view.state.doc, left))
      .setMeta("addToHistory", false),
  );
}
