import { Fragment, type Node as PMNode, type ResolvedPos, type Schema } from "@tiptap/pm/model";
import {
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/**
 * Tabs are ordinary nested blocks: a `tabs` block whose children are `tab` blocks, each holding
 * the tab's content as its own children. Which tab is showing is per-viewer state kept in this
 * plugin (never in the document), drawn with node decorations so hidden tabs stay in the
 * document for collaboration, search and export.
 */

export const TABS = "tabs";
export const TAB = "tab";
const CONTAINER = "blockContainer";
const GROUP = "blockGroup";
const SYNC_META = "y-sync$";
const STORAGE_PREFIX = "easel-tabs:";

export type TabInfo = { id: string; title: string; icon: string };
export type TabsGroup = { id: string; tabs: TabInfo[]; active: string };

type Located = { id: string; pos: number; node: PMNode; tabs: { pos: number; node: PMNode }[] };

type TabsState = {
  chosen: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, TabsGroup>;
  located: Located[];
  decorations: DecorationSet;
  entering: string | null;
  hold: { id: string; height: number } | null;
};

type TabsMeta =
  | { kind: "activate"; group: string; tab: string; hold?: number }
  | { kind: "release" };

export const tabsKey = new PluginKey<TabsState>("easel-tabs");

export const tabDomId = (id: string) => `easel-tab-${id}`;
export const panelDomId = (id: string) => `easel-tabpanel-${id}`;

const newId = () => crypto.randomUUID();

export const kindOf = (node: PMNode | null | undefined): string | undefined =>
  node?.type.name === CONTAINER ? node.firstChild?.type.name : undefined;

const childGroup = (node: PMNode): PMNode | null =>
  node.childCount > 1 && node.lastChild?.type.name === GROUP ? node.lastChild : null;

const kidsOf = (node: PMNode): PMNode[] => {
  const out: PMNode[] = [];
  childGroup(node)?.forEach((child) => out.push(child));
  return out;
};

const remembered = new Map<string, string | null>();

function rememberedTab(group: string): string | null {
  if (!remembered.has(group)) {
    let value: string | null = null;
    try {
      value = localStorage.getItem(STORAGE_PREFIX + group);
    } catch {}
    remembered.set(group, value);
  }
  return remembered.get(group) ?? null;
}

function rememberTab(group: string, tab: string) {
  remembered.set(group, tab);
  try {
    localStorage.setItem(STORAGE_PREFIX + group, tab);
  } catch {}
}

export function locateTabs(doc: PMNode): Located[] {
  const out: Located[] = [];
  doc.descendants((node, pos) => {
    if (node.type.isInGroup("blockContent")) return false;
    if (kindOf(node) !== TABS) return true;
    const group = childGroup(node);
    const tabs: Located["tabs"] = [];
    if (group) {
      const start = pos + 1 + node.firstChild!.nodeSize + 1;
      group.forEach((child, offset) => {
        if (kindOf(child) === TAB) tabs.push({ pos: start + offset, node: child });
      });
    }
    out.push({ id: String(node.attrs.id ?? ""), pos, node, tabs });
    return true;
  });
  return out;
}

const tabInfo = (node: PMNode): TabInfo => ({
  id: String(node.attrs.id ?? ""),
  title: String(node.firstChild?.attrs.title ?? ""),
  icon: String(node.firstChild?.attrs.icon ?? ""),
});

function pickActive(group: string, tabs: TabInfo[], chosen: ReadonlyMap<string, string>) {
  const has = (id: string | null | undefined) => !!id && tabs.some((tab) => tab.id === id);
  const picked = chosen.get(group);
  if (has(picked)) return picked!;
  const stored = rememberedTab(group);
  if (has(stored)) return stored!;
  return tabs[0]?.id ?? "";
}

const sameGroup = (a: TabsGroup, tabs: TabInfo[], active: string) =>
  a.active === active &&
  a.tabs.length === tabs.length &&
  a.tabs.every(
    (tab, i) =>
      tab.id === tabs[i]!.id && tab.title === tabs[i]!.title && tab.icon === tabs[i]!.icon,
  );

function build(
  doc: PMNode,
  chosen: ReadonlyMap<string, string>,
  previous: TabsState | null,
  entering: string | null,
  hold: TabsState["hold"],
): TabsState {
  const located = locateTabs(doc);
  const groups = new Map<string, TabsGroup>();
  const decorations: Decoration[] = [];
  for (const entry of located) {
    const tabs = entry.tabs.map((tab) => tabInfo(tab.node));
    const active = pickActive(entry.id, tabs, chosen);
    const before = previous?.groups.get(entry.id);
    groups.set(
      entry.id,
      before && sameGroup(before, tabs, active) ? before : { id: entry.id, tabs, active },
    );
    if (hold?.id === entry.id)
      decorations.push(
        Decoration.node(entry.pos, entry.pos + entry.node.nodeSize, {
          style: `min-height: ${hold.height}px`,
        }),
      );
    for (const tab of entry.tabs) {
      const id = String(tab.node.attrs.id ?? "");
      const on = id === active;
      decorations.push(
        Decoration.node(tab.pos, tab.pos + tab.node.nodeSize, {
          "data-tab-panel": on ? "active" : "hidden",
          ...(on && entering === id ? { "data-tab-enter": "" } : {}),
          role: "tabpanel",
          id: panelDomId(id),
          "aria-labelledby": tabDomId(id),
        }),
      );
    }
  }
  return {
    chosen,
    groups,
    located,
    decorations: DecorationSet.create(doc, decorations),
    entering,
    hold,
  };
}

/** The (tabs, tab) pairs that contain a position, innermost first. */
export function tabAncestors($pos: ResolvedPos): [string, string][] {
  const out: [string, string][] = [];
  for (let depth = $pos.depth; depth >= 2; depth--) {
    const node = $pos.node(depth);
    if (kindOf(node) !== TAB) continue;
    const owner = $pos.node(depth - 2);
    if (kindOf(owner) === TABS) out.push([String(owner.attrs.id), String(node.attrs.id)]);
  }
  return out;
}

function followSelection(state: TabsState, selection: Selection): Map<string, string> | null {
  let next: Map<string, string> | null = null;
  for (const [group, tab] of tabAncestors(selection.$head)) {
    const current = state.groups.get(group);
    if (!current || current.active === tab) continue;
    next ??= new Map(state.chosen);
    next.set(group, tab);
  }
  return next;
}

const emptyParagraph = (schema: Schema) =>
  schema.nodes[CONTAINER]!.create({ id: newId() }, schema.nodes.paragraph!.create());

const withKids = (tab: PMNode, kids: PMNode[], schema: Schema) =>
  tab.copy(
    Fragment.from(
      kids.length ? [tab.firstChild!, schema.nodes[GROUP]!.create(null, kids)] : [tab.firstChild!],
    ),
  );

export function createTab(schema: Schema, title: string, kids: PMNode[] = []): PMNode {
  return schema.nodes[CONTAINER]!.create({ id: newId() }, [
    schema.nodes[TAB]!.create({ title }),
    schema.nodes[GROUP]!.create(null, kids.length ? kids : [emptyParagraph(schema)]),
  ]);
}

/** A tabs block with only tabs as children, each with at least one block, or null if it already is one. */
export function repairTabs(node: PMNode, schema: Schema): PMNode | null {
  const kids = kidsOf(node);
  if (kids.length && kids.every((kid) => kindOf(kid) === TAB && kidsOf(kid).length)) return null;
  const tabs: PMNode[] = [];
  const lead: PMNode[] = [];
  for (const kid of kids) {
    if (kindOf(kid) === TAB) tabs.push(kid);
    else if (tabs.length) {
      const last = tabs[tabs.length - 1]!;
      tabs[tabs.length - 1] = withKids(last, [...kidsOf(last), kid], schema);
    } else lead.push(kid);
  }
  if (!tabs.length) tabs.push(createTab(schema, "Tab 1", lead));
  else if (lead.length) tabs[0] = withKids(tabs[0]!, [...lead, ...kidsOf(tabs[0]!)], schema);
  const filled = tabs.map((tab) =>
    kidsOf(tab).length ? tab : withKids(tab, [emptyParagraph(schema)], schema),
  );
  return node.copy(Fragment.from([node.firstChild!, schema.nodes[GROUP]!.create(null, filled)]));
}

function findRepair(doc: PMNode, schema: Schema): ((tr: Transaction) => void) | null {
  let repair: ((tr: Transaction) => void) | null = null;
  doc.descendants((node, pos) => {
    if (repair || node.type.isInGroup("blockContent")) return false;
    const kind = kindOf(node);
    if (kind === TAB) {
      const $pos = doc.resolve(pos);
      const owner = $pos.depth >= 1 ? $pos.node($pos.depth - 1) : null;
      if (kindOf(owner) !== TABS) {
        const kids = kidsOf(node);
        repair = (tr) =>
          tr.replaceWith(pos, pos + node.nodeSize, kids.length ? kids : emptyParagraph(schema));
        return false;
      }
    } else if (kind === TABS) {
      const fixed = repairTabs(node, schema);
      if (fixed) {
        repair = (tr) => tr.replaceWith(pos, pos + node.nodeSize, fixed);
        return false;
      }
    }
    return true;
  });
  return repair;
}

/** Steps that restore the tabs structure after an edit broke it, or null when it is intact. */
export function normaliseTabs(state: EditorState): Transaction | null {
  if (!state.schema.nodes[TABS] || !state.schema.nodes[TAB]) return null;
  const tr = state.tr;
  for (let i = 0; i < 64; i++) {
    const repair = findRepair(tr.doc, state.schema);
    if (!repair) break;
    repair(tr);
  }
  return tr.docChanged ? tr : null;
}

const listeners = new WeakMap<EditorView, Set<() => void>>();

export function subscribeTabs(view: EditorView, listener: () => void): () => void {
  let set = listeners.get(view);
  if (!set) {
    set = new Set();
    listeners.set(view, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

export function tabsGroup(state: EditorState, id: string): TabsGroup | undefined {
  return tabsKey.getState(state)?.groups.get(id);
}

function locate(state: EditorState, group: string) {
  return tabsKey.getState(state)?.located.find((entry) => entry.id === group);
}

/** Show a tab. The caret follows when it sat in a sibling tab, so it never ends up hidden. */
export function activateTab(view: EditorView, group: string, tab: string, hold?: number) {
  rememberTab(group, tab);
  const { state } = view;
  const tr = state.tr
    .setMeta(tabsKey, { kind: "activate", group, tab, hold })
    .setMeta("addToHistory", false);
  const inSibling = tabAncestors(state.selection.$head).some(
    ([owner, current]) => owner === group && current !== tab,
  );
  const target = locate(state, group)?.tabs.find((entry) => entry.node.attrs.id === tab);
  if (inSibling && target) {
    const start = Selection.findFrom(state.doc.resolve(target.pos + 1), 1, true);
    if (start) tr.setSelection(start);
  }
  view.dispatch(tr);
}

export function releaseTabsHeight(view: EditorView) {
  if (!tabsKey.getState(view.state)?.hold) return;
  view.dispatch(view.state.tr.setMeta(tabsKey, { kind: "release" }).setMeta("addToHistory", false));
}

/** Move the tab at `from` to index `to` within its tabs block, as one undoable change. */
export function moveTab(view: EditorView, group: string, from: number, to: number) {
  const entry = locate(view.state, group);
  const moving = entry?.tabs[from];
  const anchor = entry?.tabs[to];
  if (!entry || !moving || !anchor || from === to) return;
  const { state } = view;
  const hadCaret = tabAncestors(state.selection.$head).some(
    ([owner, tab]) => owner === group && tab === moving.node.attrs.id,
  );
  const tr = state.tr.delete(moving.pos, moving.pos + moving.node.nodeSize);
  const at = tr.mapping.map(to > from ? anchor.pos + anchor.node.nodeSize : anchor.pos);
  tr.insert(at, moving.node);
  if (hadCaret) {
    const caret = Selection.findFrom(tr.doc.resolve(at + 1), 1, true);
    if (caret) tr.setSelection(caret);
  }
  view.dispatch(tr);
}

/** Put the caret at the start of a tab's content, focusing the editor. */
export function focusTab(view: EditorView, group: string, tab: string, side: "start" | "end") {
  const target = locate(view.state, group)?.tabs.find((entry) => entry.node.attrs.id === tab);
  if (!target) return;
  const end = target.pos + target.node.nodeSize;
  const selection =
    side === "start"
      ? Selection.findFrom(view.state.doc.resolve(target.pos + 1), 1, true)
      : Selection.findFrom(view.state.doc.resolve(end - 1), -1, true);
  if (!selection) return;
  view.focus();
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
}

export function tabHasContent(state: EditorState, group: string, tab: string): boolean {
  const target = locate(state, group)?.tabs.find((entry) => entry.node.attrs.id === tab);
  if (!target) return false;
  const kids = kidsOf(target.node);
  return kids.some(
    (kid) => kid.childCount > 1 || kid.firstChild?.type.name !== "paragraph" || kid.textContent,
  );
}

type BlockAt = { container: PMNode; pos: number; depth: number; $pos: ResolvedPos };

function caretBlock(state: EditorState): BlockAt | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const $pos = selection.$from;
  const depth = $pos.depth - 1;
  if (depth < 1 || $pos.node(depth).type.name !== CONTAINER) return null;
  return { container: $pos.node(depth), pos: $pos.before(depth), depth, $pos };
}

/** The block the caret is in, when that block is a direct child of a tab. */
function tabChild(state: EditorState): BlockAt | null {
  const at = caretBlock(state);
  if (!at || at.depth < 3) return null;
  return kindOf(at.$pos.node(at.depth - 2)) === TAB ? at : null;
}

const isEmptyParagraph = (container: PMNode) =>
  container.firstChild?.type.name === "paragraph" &&
  container.firstChild.childCount === 0 &&
  container.childCount === 1;

/**
 * Backspace at the start of a block directly inside a tab. BlockNote would lift the block out
 * of its parent, which here means out of the tab; instead it merges with the block above, as it
 * would at the top of a page, and does nothing at the very start of a tab.
 */
export function tabBackspace(view: EditorView): boolean {
  const { state } = view;
  const at = tabChild(state);
  if (!at || at.$pos.parentOffset !== 0) return false;
  if (at.container.firstChild?.type.name !== "paragraph") return false;
  const index = at.$pos.index(at.depth - 1);
  const group = at.$pos.node(at.depth - 1);
  const end = at.pos + at.container.nodeSize;
  if (index === 0) {
    if (isEmptyParagraph(at.container) && group.childCount > 1) {
      const tr = state.tr.delete(at.pos, end);
      const next = Selection.findFrom(tr.doc.resolve(at.pos), 1, true);
      if (next) tr.setSelection(next);
      view.dispatch(tr.scrollIntoView());
    }
    return true;
  }
  let prevPos = at.pos - group.child(index - 1).nodeSize;
  let prev = group.child(index - 1);
  while (kindOf(prev) !== TABS) {
    const kids = kidsOf(prev);
    if (!kids.length) break;
    let pos = prevPos + 1 + prev.firstChild!.nodeSize + 1;
    for (const kid of kids.slice(0, -1)) pos += kid.nodeSize;
    prev = kids[kids.length - 1]!;
    prevPos = pos;
  }
  const content = prev.firstChild!;
  const tr = state.tr;
  if (content.type.spec.content === "inline*" && kindOf(prev) !== TABS) {
    const own = childGroup(at.container);
    if (own) {
      const ownStart = end - 1 - own.nodeSize;
      tr.replaceWith(ownStart, end - 1, Fragment.empty);
      tr.insert(tr.mapping.map(end), own.content);
    }
    const contentEnd = prevPos + 1 + content.nodeSize - 1;
    tr.delete(contentEnd, at.pos + 2);
    view.dispatch(tr.scrollIntoView());
    return true;
  }
  if (isEmptyParagraph(at.container)) tr.delete(at.pos, end);
  tr.setSelection(NodeSelection.create(tr.doc, prevPos + 1));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Enter in an empty block directly inside a tab adds a block below rather than leaving the tab. */
export function tabEnter(view: EditorView): boolean {
  const { state } = view;
  const at = tabChild(state);
  if (!at || !isEmptyParagraph(at.container)) return false;
  const end = at.pos + at.container.nodeSize;
  const tr = state.tr.insert(end, emptyParagraph(state.schema));
  tr.setSelection(TextSelection.create(tr.doc, end + 2));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Shift+Tab on a block directly inside a tab: there is nowhere to lift it to, so do nothing. */
export const tabOutdentBlocked = (state: EditorState): boolean => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 3; depth--)
    if ($from.node(depth).type.name === CONTAINER) return kindOf($from.node(depth - 2)) === TAB;
  return false;
};

/** Tab right below a tabs block would nest the block into its last tab; do nothing instead. */
export const tabIndentBlocked = (state: EditorState): boolean => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 1; depth--) {
    if ($from.node(depth).type.name !== CONTAINER) continue;
    const index = $from.index(depth - 1);
    return index > 0 && kindOf($from.node(depth - 1).child(index - 1)) === TABS;
  }
  return false;
};

/** Delete at the very end of a tab would pull the next tab or the block after the tabs into it. */
export function tabDeleteBlocked(state: EditorState): boolean {
  const at = caretBlock(state);
  if (!at || at.$pos.parentOffset !== at.$pos.parent.content.size) return false;
  if (childGroup(at.container)) return false;
  for (let depth = at.depth; depth >= 3; depth -= 2) {
    const group = at.$pos.node(depth - 1);
    if (at.$pos.index(depth - 1) !== group.childCount - 1) return false;
    if (kindOf(at.$pos.node(depth - 2)) === TAB) return true;
  }
  return false;
}

export function tabsPlugin(): Plugin<TabsState> {
  return new Plugin<TabsState>({
    key: tabsKey,
    state: {
      init: (_, state) => build(state.doc, new Map(), null, null, null),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(tabsKey) as TabsMeta | undefined;
        let { chosen, entering, hold } = value;
        let dirty = tr.docChanged;
        if (tr.docChanged) {
          entering = null;
          hold = null;
        }
        if (meta?.kind === "activate") {
          const next = new Map(chosen);
          next.set(meta.group, meta.tab);
          chosen = next;
          entering = meta.tab;
          hold = meta.hold ? { id: meta.group, height: meta.hold } : null;
          dirty = true;
        } else if (meta?.kind === "release") {
          hold = null;
          dirty = true;
        }
        let next = dirty ? build(state.doc, chosen, value, entering, hold) : value;
        if (tr.selectionSet && !tr.getMeta(SYNC_META)) {
          const followed = followSelection(next, state.selection);
          if (followed) {
            const shown = tabAncestors(state.selection.$head)[0]?.[1] ?? null;
            next = build(state.doc, followed, next, shown, null);
          }
        }
        return next;
      },
    },
    props: {
      decorations: (state) => tabsKey.getState(state)?.decorations,
    },
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      if (transactions.some((tr) => tr.getMeta(SYNC_META))) return null;
      return normaliseTabs(state);
    },
    view: () => ({
      update(view, previous) {
        if (tabsKey.getState(view.state) === tabsKey.getState(previous)) return;
        for (const listener of listeners.get(view) ?? []) listener();
      },
    }),
  });
}
