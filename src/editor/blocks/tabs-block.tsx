"use client";

import { fitTabs } from "@/database/view-tabs";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { IconPicker, teamspaceIconToValue, teamspaceValueToString } from "@/ui/emoji-picker";
import { ArrowLeft, ArrowRight, ChevronDown, Copy, Pencil, Plus, Smile, Trash2 } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { createBlockNoteExtension } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { EditorView } from "@tiptap/pm/view";
import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { liveView } from "../live-view";
import {
  type TabInfo,
  type TabsGroup,
  activateTab,
  focusTab,
  moveTab,
  panelDomId,
  releaseTabsHeight,
  subscribeTabs,
  tabBackspace,
  tabDeleteBlocked,
  tabDomId,
  tabEnter,
  tabHasContent,
  tabIndentBlocked,
  tabOutdentBlocked,
  tabsGroup,
  tabsPlugin,
} from "./tabs-state";

export const TAB_STYLES = ["underline", "pills"] as const;
export const TAB_ALIGNMENTS = ["left", "center"] as const;

const GAP = 2;

export const tabBlock = (title: string) => ({
  type: "tab",
  props: { title },
  children: [{ type: "paragraph", content: [] }],
});

export const tabsBlock = () => ({
  type: "tabs",
  children: [tabBlock("Tab 1"), tabBlock("Tab 2")],
});

const stripIds = (block: any): any => {
  const { id: _id, children, ...rest } = block;
  void _id;
  return { ...rest, children: (children ?? []).map(stripIds) };
};

const withView =
  (run: (view: EditorView) => boolean) =>
  ({ editor }: { editor: any }) => {
    const view = liveView(editor);
    return !!view && editor.isEditable && run(view);
  };

const tabsKeys = createBlockNoteExtension({
  key: "easel-tabs",
  plugins: [tabsPlugin()],
  keyboardShortcuts: {
    Backspace: withView(tabBackspace),
    Enter: withView(tabEnter),
    Delete: withView((view) => tabDeleteBlocked(view.state)),
    Tab: withView((view) => tabIndentBlocked(view.state)),
    "Shift-Tab": withView((view) => tabOutdentBlocked(view.state)),
  },
});

function useTabs(view: EditorView | null, id: string): TabsGroup | undefined {
  const subscribe = useCallback(
    (listener: () => void) => (view ? subscribeTabs(view, listener) : () => {}),
    [view],
  );
  return useSyncExternalStore(
    subscribe,
    () => (view ? tabsGroup(view.state, id) : undefined),
    () => undefined,
  );
}

function useEditable(editor: any): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const tiptap = editor?._tiptapEditor;
      tiptap?.on("update", listener);
      return () => tiptap?.off("update", listener);
    },
    [editor],
  );
  return useSyncExternalStore(
    subscribe,
    () => !!editor?.isEditable,
    () => false,
  );
}

function TabIcon({ icon, size = 16 }: { icon: string; size?: number }) {
  const value = teamspaceIconToValue(icon || null);
  if (!value) return null;
  return <PageIcon icon={value} size={size} fallback={false} className="easel-tab-icon" />;
}

function TabFace({ tab }: { tab: TabInfo }) {
  return (
    <>
      <TabIcon icon={tab.icon} />
      <span className="easel-tab-label">{tab.title || "Untitled"}</span>
    </>
  );
}

function RenameInput({
  tab,
  onDone,
}: {
  tab: TabInfo;
  onDone: (title: string | null) => void;
}) {
  const [value, setValue] = useState(tab.title);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <span className="easel-tab easel-tab-renaming">
      <TabIcon icon={tab.icon} />
      <input
        autoFocus
        aria-label="Tab name"
        className="easel-tab-input"
        value={value}
        maxLength={120}
        size={Math.max(4, value.length + 1)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            finish(value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish(null);
          }
        }}
      />
    </span>
  );
}

type TabActions = {
  rename: () => void;
  icon: () => void;
  duplicate: () => void;
  move: (step: -1 | 1) => void;
  remove: () => void;
};

function TabMenuContent({
  tabId,
  first,
  last,
  actions,
  onCloseAutoFocus,
}: {
  tabId: string;
  first: boolean;
  last: boolean;
  actions: TabActions;
  onCloseAutoFocus: (e: Event) => void;
}) {
  return (
    <MenuContent
      align="start"
      sideOffset={6}
      className="w-[220px]"
      onCloseAutoFocus={onCloseAutoFocus}
      onPointerDownOutside={(e) => {
        const target = e.target as Element | null;
        if (e.detail.originalEvent.button === 2 && target?.closest?.(`#${globalThis.CSS.escape(tabId)}`))
          e.preventDefault();
      }}
    >
      <MenuItem icon={<Pencil size={16} />} shortcut="F2" onSelect={actions.rename}>
        Rename
      </MenuItem>
      <MenuItem icon={<Smile size={16} />} onSelect={actions.icon}>
        Change icon
      </MenuItem>
      <MenuItem icon={<Copy size={16} />} onSelect={actions.duplicate}>
        Duplicate
      </MenuItem>
      <MenuItem icon={<ArrowLeft size={16} />} disabled={first} onSelect={() => actions.move(-1)}>
        Move left
      </MenuItem>
      <MenuItem icon={<ArrowRight size={16} />} disabled={last} onSelect={() => actions.move(1)}>
        Move right
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Trash2 size={16} />} destructive onSelect={actions.remove}>
        Delete
      </MenuItem>
    </MenuContent>
  );
}

function SortableTab({
  tab,
  active,
  editable,
  menuOpen,
  renaming,
  iconOpen,
  tabRef,
  onClick,
  onKeyDown,
  onContextMenu,
  onRenameDone,
  onIconOpenChange,
  iconPicker,
  menu,
}: {
  tab: TabInfo;
  active: boolean;
  editable: boolean;
  menuOpen: boolean;
  renaming: boolean;
  iconOpen: boolean;
  tabRef: (node: HTMLButtonElement | null) => void;
  onClick: (e: React.MouseEvent) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onContextMenu: () => void;
  onRenameDone: (title: string | null) => void;
  onIconOpenChange: (open: boolean) => void;
  iconPicker: ReactNode;
  menu: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tab.id,
    disabled: !editable || renaming,
  });
  return (
    <Popover open={iconOpen} onOpenChange={onIconOpenChange}>
      <PopoverAnchor asChild>
        <div
          ref={setNodeRef}
          className="easel-tab-slot"
          data-active={active || undefined}
          data-dragging={isDragging || undefined}
          style={{ transform: CSS.Translate.toString(transform), transition }}
        >
          {renaming ? (
            <RenameInput tab={tab} onDone={onRenameDone} />
          ) : (
            <button
              ref={tabRef}
              type="button"
              {...attributes}
              {...listeners}
              id={tabDomId(tab.id)}
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              aria-controls={panelDomId(tab.id)}
              aria-haspopup={editable ? "menu" : undefined}
              aria-expanded={editable ? menuOpen : undefined}
              data-open={menuOpen || iconOpen || undefined}
              className="easel-tab"
              onClick={onClick}
              onKeyDown={onKeyDown}
              onContextMenu={(e) => {
                if (!editable) return;
                e.preventDefault();
                onContextMenu();
              }}
            >
              <TabFace tab={tab} />
            </button>
          )}
          {menu}
        </div>
      </PopoverAnchor>
      {iconPicker}
    </Popover>
  );
}

function TabsStrip({
  editor,
  blockId,
  tabStyle,
  align,
  fullWidth,
}: {
  editor: any;
  blockId: string;
  tabStyle: string;
  align: string;
  fullWidth: boolean;
}) {
  const view = liveView(editor);
  const group = useTabs(view, blockId);
  const editable = useEditable(editor);
  const tabs = group?.tabs ?? [];
  const active = group?.active ?? "";
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [iconFor, setIconFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TabInfo | null>(null);
  const [widths, setWidths] = useState<number[]>([]);
  const [moreWidth, setMoreWidth] = useState(0);
  const [available, setAvailable] = useState(Number.POSITIVE_INFINITY);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const handoff = useRef<(() => void) | null>(null);
  const dragged = useRef(false);
  const closed = useRef({ id: "", at: 0 });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const signature = tabs.map((tab) => `${tab.id}:${tab.title}:${tab.icon}`).join("|");

  useLayoutEffect(() => {
    const track = trackRef.current;
    const measure = measureRef.current;
    if (!track || !measure) return;
    const read = () => {
      const faces = [...measure.children] as HTMLElement[];
      const more = faces.pop();
      setWidths(faces.map((el) => el.getBoundingClientRect().width));
      setMoreWidth(more?.getBoundingClientRect().width ?? 0);
      const add = addRef.current;
      setAvailable(track.clientWidth - (add ? add.offsetWidth + GAP : 0));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(track);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [signature, tabStyle, editable]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const keep = (e: Event) => e.stopPropagation();
    root.addEventListener("mousedown", keep);
    return () => root.removeEventListener("mousedown", keep);
  }, [view]);

  const activeIndex = tabs.findIndex((tab) => tab.id === active);
  const { visible, hidden } = useMemo(
    () =>
      widths.length === tabs.length
        ? fitTabs(widths, available, { gap: GAP, moreWidth, activeIndex })
        : { visible: tabs.map((_, i) => i), hidden: [] as number[] },
    [widths, available, moreWidth, activeIndex, tabs],
  );
  const shown = visible.map((i) => tabs[i]!).filter(Boolean);
  const overflow = hidden.map((i) => tabs[i]!).filter(Boolean);

  if (!view) return null;

  const show = (id: string, hold = true) => {
    if (id === active) return;
    const outer = rootRef.current?.closest(".bn-block-outer");
    const height = hold ? outer?.getBoundingClientRect().height : undefined;
    activateTab(view, blockId, id, height ? Math.round(height) : undefined);
  };

  const focusTabButton = (id: string) =>
    requestAnimationFrame(() => tabRefs.current.get(id)?.focus({ preventScroll: true }));

  const openMenu = (id: string) => {
    if (!editor.isEditable) return;
    setIconFor(null);
    setMenuFor(id);
  };

  const rename = (id: string, title: string) => {
    if (!editor.isEditable) return;
    editor.updateBlock(id, { props: { title } });
  };

  const add = () => {
    if (!editor.isEditable || !tabs.length) return;
    const last = tabs[tabs.length - 1]!;
    const [inserted] = editor.insertBlocks([tabBlock(`Tab ${tabs.length + 1}`)], last.id, "after");
    if (!inserted) return;
    activateTab(view, blockId, inserted.id);
    setRenaming(inserted.id);
  };

  const duplicate = (id: string) => {
    const source = editor.getBlock(id);
    if (!source || !editor.isEditable) return;
    const [inserted] = editor.insertBlocks([stripIds(source)], id, "after");
    if (inserted) activateTab(view, blockId, inserted.id);
  };

  const move = (id: string, step: -1 | 1) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const to = index + step;
    if (index < 0 || to < 0 || to >= tabs.length || !editor.isEditable) return;
    moveTab(view, blockId, index, to);
    focusTabButton(id);
  };

  const remove = (id: string) => {
    if (!editor.isEditable) return;
    if (tabs.length <= 1) {
      editor.removeBlocks([blockId]);
      return;
    }
    const index = tabs.findIndex((tab) => tab.id === id);
    const neighbour = tabs[index - 1] ?? tabs[index + 1];
    if (id === active && neighbour) activateTab(view, blockId, neighbour.id);
    editor.removeBlocks([id]);
    if (neighbour) focusTabButton(neighbour.id);
  };

  const askRemove = (tab: TabInfo) => {
    if (tabHasContent(view.state, blockId, tab.id)) setDeleting(tab);
    else remove(tab.id);
  };

  const onDragEnd = (event: DragEndEvent) => {
    dragged.current = true;
    requestAnimationFrame(() => {
      dragged.current = false;
    });
    if (!event.over || event.active.id === event.over.id) return;
    const from = tabs.findIndex((tab) => tab.id === event.active.id);
    const to = tabs.findIndex((tab) => tab.id === event.over!.id);
    if (from >= 0 && to >= 0 && editor.isEditable) moveTab(view, blockId, from, to);
  };

  const onTabKeyDown = (tab: TabInfo) => (e: React.KeyboardEvent) => {
    const index = shown.findIndex((x) => x.id === tab.id);
    const go = (target: TabInfo | undefined) => {
      if (!target) return;
      e.preventDefault();
      show(target.id, false);
      focusTabButton(target.id);
    };
    if (e.key === "ArrowRight") go(shown[(index + 1) % shown.length]);
    else if (e.key === "ArrowLeft") go(shown[(index - 1 + shown.length) % shown.length]);
    else if (e.key === "Home") go(shown[0]);
    else if (e.key === "End") go(shown[shown.length - 1]);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusTab(view, blockId, active, "start");
    } else if (editable && (e.key === "F2" || e.key === "Enter")) {
      e.preventDefault();
      setMenuFor(null);
      setRenaming(tab.id);
    } else if (editable && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      openMenu(tab.id);
    }
  };

  const actionsFor = (tab: TabInfo): TabActions => ({
    rename: () => {
      handoff.current = () => setRenaming(tab.id);
    },
    icon: () => {
      handoff.current = () => setIconFor(tab.id);
    },
    duplicate: () => duplicate(tab.id),
    move: (step) => {
      handoff.current = () => move(tab.id, step);
    },
    remove: () => {
      handoff.current = () => askRemove(tab);
    },
  });

  return (
    <div
      ref={rootRef}
      className="easel-tabs-strip"
      data-style={tabStyle}
      data-align={align}
      data-full={fullWidth || undefined}
      contentEditable={false}
      suppressContentEditableWarning
      onPointerLeave={() => releaseTabsHeight(view)}
    >
      <div ref={trackRef} className="easel-tabs-track">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            dragged.current = false;
          }}
        >
          <SortableContext
            items={shown.map((tab) => tab.id)}
            strategy={horizontalListSortingStrategy}
          >
            <div role="tablist" aria-label="Tabs" className="easel-tabs-list">
              {shown.map((tab) => {
                const index = tabs.indexOf(tab);
                return (
                  <SortableTab
                    key={tab.id}
                    tab={tab}
                    active={tab.id === active}
                    editable={editable}
                    menuOpen={menuFor === tab.id}
                    renaming={renaming === tab.id}
                    iconOpen={iconFor === tab.id}
                    tabRef={(node) => {
                      if (node) tabRefs.current.set(tab.id, node);
                      else tabRefs.current.delete(tab.id);
                    }}
                    onClick={(e) => {
                      if (dragged.current) return;
                      if (e.detail === 2 && editable) {
                        setMenuFor(null);
                        setRenaming(tab.id);
                        return;
                      }
                      if (tab.id !== active) return show(tab.id);
                      const justClosed =
                        closed.current.id === tab.id && performance.now() - closed.current.at < 400;
                      if (!justClosed) openMenu(tab.id);
                    }}
                    onKeyDown={onTabKeyDown(tab)}
                    onContextMenu={() => {
                      show(tab.id, false);
                      requestAnimationFrame(() => openMenu(tab.id));
                    }}
                    onRenameDone={(title) => {
                      setRenaming(null);
                      const next = title?.trim();
                      if (next !== undefined && next !== tab.title) rename(tab.id, next);
                      focusTabButton(tab.id);
                    }}
                    onIconOpenChange={(open) => setIconFor(open ? tab.id : null)}
                    iconPicker={
                      iconFor === tab.id ? (
                        <PopoverContent align="start" sideOffset={6} className="w-auto p-0">
                          <IconPicker
                            value={teamspaceIconToValue(tab.icon || null)}
                            allowedTabs={["Icons", "Emoji"]}
                            onChange={(picked) => {
                              editor.updateBlock(tab.id, {
                                props: { icon: teamspaceValueToString(picked) ?? "" },
                              });
                              setIconFor(null);
                              focusTabButton(tab.id);
                            }}
                            onRemove={
                              tab.icon
                                ? () => {
                                    editor.updateBlock(tab.id, { props: { icon: "" } });
                                    setIconFor(null);
                                    focusTabButton(tab.id);
                                  }
                                : undefined
                            }
                          />
                        </PopoverContent>
                      ) : null
                    }
                    menu={
                      editable ? (
                        <Menu
                          modal={false}
                          open={menuFor === tab.id}
                          onOpenChange={(open) => {
                            if (!open) closed.current = { id: tab.id, at: performance.now() };
                            setMenuFor(open ? tab.id : null);
                          }}
                        >
                          <MenuTrigger asChild>
                            <span
                              aria-hidden
                              tabIndex={-1}
                              className="pointer-events-none absolute inset-0"
                            />
                          </MenuTrigger>
                          {menuFor === tab.id ? (
                            <TabMenuContent
                              tabId={tabDomId(tab.id)}
                              first={index === 0}
                              last={index === tabs.length - 1}
                              actions={actionsFor(tab)}
                              onCloseAutoFocus={(e) => {
                                e.preventDefault();
                                const next = handoff.current;
                                handoff.current = null;
                                if (next) requestAnimationFrame(next);
                                else tabRefs.current.get(tab.id)?.focus({ preventScroll: true });
                              }}
                            />
                          ) : null}
                        </Menu>
                      ) : null
                    }
                  />
                );
              })}
              {overflow.length ? (
                <MoreTabs tabs={overflow} onSelect={(id) => show(id, false)} />
              ) : null}
            </div>
          </SortableContext>
        </DndContext>
        {editable ? (
          <Tooltip label="Add a tab">
            <button
              ref={addRef}
              type="button"
              aria-label="Add tab"
              className="easel-tabs-add"
              onClick={add}
            >
              <Plus size={16} />
            </button>
          </Tooltip>
        ) : null}
      </div>

      <div aria-hidden className="easel-tabs-measure">
        <div ref={measureRef} className="easel-tabs-list">
          {tabs.map((tab) => (
            <span key={tab.id} className="easel-tab-slot">
              <span className="easel-tab">
                <TabFace tab={tab} />
              </span>
            </span>
          ))}
          <span className="easel-tab-slot">
            <span className="easel-tab">
              {tabs.length} more
              <ChevronDown size={14} />
            </span>
          </span>
        </div>
      </div>

      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent maxWidth={400}>
          <DialogHeader
            title="Delete this tab?"
            description={
              deleting
                ? `“${deleting.title || "Untitled"}” and everything in it will be deleted.`
                : undefined
            }
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="dangerFill"
              autoFocus
              onClick={() => {
                const target = deleting;
                setDeleting(null);
                if (target) remove(target.id);
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MoreTabs({ tabs, onSelect }: { tabs: TabInfo[]; onSelect: (id: string) => void }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${tabs.length} more tabs`}
          className="easel-tab easel-tabs-more"
        >
          {tabs.length} more
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" sideOffset={6} className="w-[240px]">
        {tabs.map((tab) => (
          <MenuItem
            key={tab.id}
            icon={tab.icon ? <TabIcon icon={tab.icon} /> : undefined}
            onSelect={() => onSelect(tab.id)}
          >
            {tab.title || "Untitled"}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

const iconText = (icon: string) =>
  icon && !icon.startsWith("lucide:") && !icon.startsWith("file:") ? `${icon} ` : "";

export const Tabs = createReactBlockSpec(
  {
    type: "tabs",
    propSchema: {
      tabStyle: { default: "underline", values: [...TAB_STYLES] as string[] },
      align: { default: "left", values: [...TAB_ALIGNMENTS] as string[] },
      fullWidth: { default: false },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => (
      <TabsStrip
        editor={editor}
        blockId={block.id}
        tabStyle={block.props.tabStyle}
        align={block.props.align}
        fullWidth={block.props.fullWidth}
      />
    ),
    toExternalHTML: () => <div />,
  },
  [tabsKeys],
);

export const Tab = createReactBlockSpec(
  {
    type: "tab",
    propSchema: {
      title: { default: "" },
      icon: { default: "" },
    },
    content: "none",
  },
  {
    meta: { selectable: false },
    render: ({ block }) => (
      <div className={cn("easel-tab-print-title")} contentEditable={false}>
        <TabIcon icon={block.props.icon} size={18} />
        {block.props.title || "Untitled"}
      </div>
    ),
    toExternalHTML: ({ block }) => (
      <h3>
        {iconText(block.props.icon)}
        {block.props.title || "Untitled"}
      </h3>
    ),
  },
);
