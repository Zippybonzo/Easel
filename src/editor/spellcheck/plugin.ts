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

export const spellcheckKey = new PluginKey<{ decorations: DecorationSet }>("easel-spellcheck");

const listeners = new Set<() => void>();

export function spellcheckEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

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

  return new Plugin<{ decorations: DecorationSet }>({
    key: spellcheckKey,
    state: {
      init: () => ({ decorations: DecorationSet.empty }),
      apply(tr, value) {
        const next = tr.getMeta(spellcheckKey) as DecorationSet | undefined;
        if (next) return { decorations: next };
        // Until the next pass, underlines ride along with the text they're on.
        return tr.docChanged ? { decorations: value.decorations.map(tr.mapping, tr.doc) } : value;
      },
    },
    props: {
      decorations: (state) => spellcheckKey.getState(state)?.decorations,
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
        const caret = selection.empty && view.hasFocus() ? selection.head : -1;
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
          card.destroy();
        },
      };
    },
  });
}

/** Issues someone chose to dismiss: kept for this session, per word. */
const ignored = new Set<string>();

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
  view.dispatch(view.state.tr.insertText(option.text, option.from, option.to).scrollIntoView());
  view.focus();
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
