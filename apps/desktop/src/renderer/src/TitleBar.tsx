import type { DesktopTabIcon } from "@easel/desktop-bridge";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  FileText,
  Inbox,
  PanelLeft,
  Plus,
  Search,
  SquarePen,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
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

  return (
    <header className="titlebar" data-platform={state.platform} data-fullscreen={state.fullscreen}>
      <div
        className="titlebar-cluster"
        data-docked={docked}
        style={{ minWidth: docked ? state.sidebarWidth : 0 }}
      >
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

      <div className="titlebar-end">
        <button
          type="button"
          className="bar-button"
          title={state.user ? `${state.user.name} · ${state.server?.host ?? ""}` : "Account"}
          aria-label="Account"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            send.appMenu(rect.left, rect.bottom + 4);
          }}
        >
          <Avatar user={state.user} />
        </button>
      </div>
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
  onClick: () => void;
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

function Avatar({ user }: { user: ChromeState["user"] }) {
  const [broken, setBroken] = useState(false);
  const initial = user?.name.trim().charAt(0) || "E";
  return (
    <span className="avatar">
      {user?.avatarUrl && !broken ? (
        <img src={user.avatarUrl} alt="" onError={() => setBroken(true)} draggable={false} />
      ) : (
        initial
      )}
    </span>
  );
}

// ----- Tabs ------------------------------------------------------------------------------

const NARROW_PX = 72;

function Tabs({ state }: { state: ChromeState }) {
  const send = api();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; order: string[] } | null>(null);
  const [narrow, setNarrow] = useState(false);

  const order = drag?.order ?? state.tabs.map((t) => t.id);
  const byId = new Map(state.tabs.map((t) => [t.id, t]));
  const tabs = order.map((id) => byId.get(id)).filter((t): t is ChromeTab => !!t);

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
            dragX={drag?.id === tab.id ? drag.dx : null}
            onPointerDown={(e) => startDrag(e, tab.id)}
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
  dragX,
  onPointerDown,
}: {
  tab: ChromeTab;
  active: boolean;
  narrow: boolean;
  dragX: number | null;
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  const send = api();
  return (
    <div
      role="tab"
      tabIndex={active ? 0 : -1}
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
        if (e.key === "Delete" || e.key === "Backspace") send.closeTab(tab.id);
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
