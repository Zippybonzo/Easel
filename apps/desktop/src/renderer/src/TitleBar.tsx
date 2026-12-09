import type { DesktopTabIcon } from "@easel/desktop-bridge";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  FileText,
  Inbox,
  Menu,
  PanelLeft,
  Plus,
  Search,
  SquarePen,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChromeState, ChromeTab } from "../../shared/ipc";
import { api, mod } from "./state";

/**
 * Notion's desktop title bar, with Easel's sidebar controls moved up into it: sidebar, search,
 * inbox and New page sit over the sidebar (the traffic lights before them on a Mac), and the
 * tabs start where the sidebar ends, after back and forward. When the sidebar's closed, it all
 * slides left together.
 */
export function TitleBar({ state }: { state: ChromeState }) {
  const send = api();
  const collapsed = state.sidebarCollapsed;
  const inbox = state.unread.inbox + state.unread.chat;
  const docked = !collapsed && state.sidebarWidth > 0;

  // The cluster's own width (traffic lights, buttons, gaps, padding). On a Mac it can be wider
  // than the sidebar's minimum, and then the divider has to sit after it, not at the sidebar.
  const clusterRef = useRef<HTMLDivElement | null>(null);
  const [clusterWidth, setClusterWidth] = useState(0);
  useLayoutEffect(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    // Sum the children, not the cluster, so the minimum we set doesn't feed back into the reading.
    const style = getComputedStyle(cluster);
    const children = [...cluster.children] as HTMLElement[];
    const gaps = (Number.parseFloat(style.columnGap) || 0) * Math.max(0, children.length - 1);
    const content = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
    setClusterWidth(
      Math.ceil(
        content +
          gaps +
          Number.parseFloat(style.paddingLeft) +
          Number.parseFloat(style.paddingRight),
      ),
    );
  }, [state.platform, state.fullscreen]);

  return (
    <header className="titlebar" data-platform={state.platform} data-fullscreen={state.fullscreen}>
      <div
        ref={clusterRef}
        className="titlebar-cluster"
        data-docked={docked}
        style={{ minWidth: docked ? Math.max(state.sidebarWidth, clusterWidth) : 0 }}
      >
        {/* A Mac has the app menu for settings and signing out; elsewhere there's no menu bar. */}
        {state.platform === "darwin" ? null : (
          <BarButton
            label="Menu"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              send.appMenu(rect.left, rect.bottom + 4);
            }}
          >
            <Menu size={17} />
          </BarButton>
        )}
        <BarButton
          label={collapsed ? "Open sidebar" : "Close sidebar"}
          shortcut={mod(state, "\\")}
          onClick={() => send.command({ type: "toggle-sidebar" })}
        >
          {collapsed ? <ChevronsRight size={17} /> : <PanelLeft size={17} />}
        </BarButton>
        <BarButton
          label="Search"
          shortcut={mod(state, "K")}
          onClick={() => send.command({ type: "quick-find" })}
        >
          <Search size={16} />
        </BarButton>
        <BarButton
          label={inbox ? `Inbox (${inbox} unread)` : "Inbox"}
          onClick={() => send.command({ type: "inbox" })}
        >
          <Inbox size={17} />
          {inbox ? <span className="bar-badge">{inbox > 99 ? "99+" : inbox}</span> : null}
        </BarButton>
        <BarButton
          label="New page"
          shortcut={state.platform === "darwin" ? "⌘⇧N" : "Ctrl+Shift+N"}
          onClick={() => send.command({ type: "new-page" })}
        >
          <SquarePen size={16} />
        </BarButton>
      </div>

      <div className="titlebar-nav">
        <BarButton
          label="Back"
          shortcut={mod(state, "[")}
          disabled={!state.canGoBack}
          onClick={() => send.back()}
        >
          <ChevronLeft size={18} />
        </BarButton>
        <BarButton
          label="Forward"
          shortcut={mod(state, "]")}
          disabled={!state.canGoForward}
          onClick={() => send.forward()}
        >
          <ChevronRight size={18} />
        </BarButton>
      </div>

      <Tabs state={state} />
    </header>
  );
}

function BarButton({
  label,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="bar-button"
      aria-label={label}
      title={shortcut ? `${label}  ${shortcut}` : label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

// ----- Tabs ------------------------------------------------------------------------------

const NARROW_PX = 72;

function Tabs({ state }: { state: ChromeState }) {
  const send = api();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; order: string[] } | null>(null);
  const [narrow, setNarrow] = useState(false);
  // The tab the arrow keys have moved to; the Tab key lands on it. Back to the open tab after
  // the open tab changes.
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => setCursor(null), [state.activeTabId]);

  const order = drag?.order ?? state.tabs.map((t) => t.id);
  const byId = new Map(state.tabs.map((t) => [t.id, t]));
  const tabs = order.map((id) => byId.get(id)).filter((t): t is ChromeTab => !!t);
  const focusable = cursor && tabs.some((t) => t.id === cursor) ? cursor : state.activeTabId;

  /** Arrow keys move focus along the strip; Enter or Space opens the tab (TabItem). */
  const moveFocus = (id: string, by: number) => {
    const index = tabs.findIndex((t) => t.id === id);
    const next = tabs[index + by];
    if (index === -1 || !next) return;
    setCursor(next.id);
    const node = [...(listRef.current?.querySelectorAll<HTMLElement>(".tab") ?? [])].find(
      (n) => n.dataset.id === next.id,
    );
    node?.focus();
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const first = list.querySelector<HTMLElement>(".tab");
      setNarrow(!!first && first.getBoundingClientRect().width < NARROW_PX);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [state.tabs.length]);

  /**
   * Dragging a tab slides it along the bar; the others make room as its middle passes theirs.
   * The new order goes to the main process on drop.
   */
  const startDrag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    const nodes = [...(listRef.current?.querySelectorAll<HTMLElement>(".tab") ?? [])];
    const rects = new Map(nodes.map((n) => [n.dataset.id!, n.getBoundingClientRect()]));
    const mine = rects.get(id);
    if (!mine) return;
    const original = state.tabs.map((t) => t.id);
    const others = original.filter((x) => x !== id);
    const origin = Math.min(...[...rects.values()].map((r) => r.left));
    const startX = e.clientX;
    const target = e.currentTarget as HTMLElement;
    let started = false;
    let order = original;

    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!started && Math.abs(dx) < 5) return;
      if (!started) {
        started = true;
        target.setPointerCapture(e.pointerId);
      }
      const centre = mine.left + dx + mine.width / 2;
      let x = origin;
      let index = 0;
      for (const other of others) {
        const width = rects.get(other)?.width ?? 0;
        if (x + width / 2 < centre) {
          index++;
          x += width;
        } else break;
      }
      order = [...others.slice(0, index), id, ...others.slice(index)];
      setDrag({ id, dx: mine.left + dx - x, order });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (started) send.moveTab(id, order.indexOf(id));
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="tabs" role="tablist" aria-label="Tabs">
      <div className="tab-list" ref={listRef}>
        {tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            active={tab.id === state.activeTabId}
            narrow={narrow}
            focusable={tab.id === focusable}
            dragX={drag?.id === tab.id ? drag.dx : null}
            onPointerDown={(e) => startDrag(e, tab.id)}
            onMoveFocus={(by) => moveFocus(tab.id, by)}
          />
        ))}
      </div>
      <button
        type="button"
        className="bar-button tab-new"
        aria-label="New tab"
        title={`New tab  ${mod(state, "T")}`}
        onClick={() => send.newTab()}
      >
        <Plus size={17} />
      </button>
    </div>
  );
}

function TabItem({
  tab,
  active,
  narrow,
  focusable,
  dragX,
  onPointerDown,
  onMoveFocus,
}: {
  tab: ChromeTab;
  active: boolean;
  narrow: boolean;
  focusable: boolean;
  dragX: number | null;
  onPointerDown: (e: React.PointerEvent) => void;
  onMoveFocus: (by: number) => void;
}) {
  const send = api();
  return (
    <div
      role="tab"
      tabIndex={focusable ? 0 : -1}
      aria-selected={active}
      className="tab"
      data-id={tab.id}
      data-active={active}
      data-narrow={narrow && !active}
      data-dragging={dragX !== null}
      title={tab.title}
      style={dragX !== null ? { transform: `translateX(${dragX}px)` } : undefined}
      onPointerDown={(e) => {
        onPointerDown(e);
        if (e.button === 0 && !active) send.activateTab(tab.id);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) send.closeTab(tab.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        send.tabMenu(tab.id);
      }}
      onKeyDown={(e) => {
        // Keys from the tab's own close button belong to that button.
        if (e.target !== e.currentTarget) return;
        switch (e.key) {
          case "Enter":
          case " ":
            e.preventDefault();
            send.activateTab(tab.id);
            break;
          case "ArrowLeft":
            e.preventDefault();
            onMoveFocus(-1);
            break;
          case "ArrowRight":
            e.preventDefault();
            onMoveFocus(1);
            break;
          case "Delete":
            send.closeTab(tab.id);
            break;
        }
      }}
    >
      <span className="tab-icon">
        {tab.loading && !tab.ready ? <span className="spinner" /> : <TabIcon icon={tab.icon} />}
      </span>
      <span className="tab-title">{tab.title}</span>
      <button
        type="button"
        className="tab-close"
        aria-label={`Close ${tab.title}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          send.closeTab(tab.id);
        }}
      >
        <X size={13} strokeWidth={2.2} />
      </button>
    </div>
  );
}

function TabIcon({ icon }: { icon: DesktopTabIcon | null }) {
  const [broken, setBroken] = useState(false);
  if (icon?.kind === "emoji") return <>{icon.value}</>;
  if (icon?.kind === "image" && !broken)
    return <img src={icon.url} alt="" draggable={false} onError={() => setBroken(true)} />;
  return <FileText size={15} strokeWidth={1.8} />;
}
