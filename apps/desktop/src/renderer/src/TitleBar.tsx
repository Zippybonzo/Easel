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
import { UpdateSlot } from "./Update";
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

  // The sidebar's width is already the effective one: the main process never lets it go below the
  // cluster's own width on a Mac (see sidebarSpace in main/window.ts), so the divider sits at the
  // same x as the sidebar's view and the tab content.
  return (
    <header className="titlebar" data-platform={state.platform} data-fullscreen={state.fullscreen}>
      <div
        className="titlebar-cluster"
        data-docked={docked}
        style={{ minWidth: docked ? state.sidebarWidth : 0 }}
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
      {/* The sidebar's workspace menu lists the accounts, where the server's new enough. */}
      {state.accountsInSidebar ? null : <AccountButton state={state} />}
      <UpdateSlot state={state} />
    </header>
  );
}

/**
 * Who you're signed in as; one click opens the account switcher (a native menu, since the pages
 * sit over anything the bar could draw). Other accounts' unread counts show as a dot, so you
 * know when to flick over.
 */
function AccountButton({ state }: { state: ChromeState }) {
  const me = state.accounts.find((a) => a.id === state.activeAccountId);
  const others = state.accounts.reduce(
    (sum, a) => (a.id === state.activeAccountId ? sum : sum + a.unread),
    0,
  );
  const name = me?.name || state.user?.name || "Account";
  return (
    <button
      type="button"
      className="account-button"
      aria-label={`Account: ${name}. Switch account`}
      title={`${name}${me ? ` — ${me.host}` : ""}\nSwitch account  ${mod(state, "⌥1…9")}`}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        api().accountMenu(rect.right - 4, rect.bottom + 4);
      }}
    >
      <Avatar name={name} url={me?.avatarUrl ?? state.user?.avatarUrl ?? null} />
      {state.accounts.length > 1 ? (
        <span className="account-count">{state.accounts.length}</span>
      ) : null}
      {others ? (
        <span className="account-dot" aria-label={`${others} unread in other accounts`} />
      ) : null}
    </button>
  );
}

function Avatar({ name, url }: { name: string; url: string | null }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  if (url && !broken)
    return <img className="avatar" src={url} alt="" onError={() => setBroken(true)} />;
  return (
    <span className="avatar avatar-initial" aria-hidden>
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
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

/** Under this a tab drops its title and keeps the icon and close button (styles.css). */
const NARROW_PX = 100;
/**
 * How tabs give up room, like Chrome's: they keep up to 240px and 120px while they fit; then they
 * shrink to 64px (icon, title and close); then inactive tabs drop to 40px, icon only; and if even
 * that doesn't fit, the strip scrolls.
 */
const COMFORT_TAB_PX = 120;
const FLOOR_TAB_PX = 64;
const ICON_TAB_PX = 40;
type TabFit = "comfy" | "tight" | "icons" | "scroll";

function Tabs({ state }: { state: ChromeState }) {
  const send = api();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; order: string[] } | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [fit, setFit] = useState<TabFit>("comfy");
  // The tab the arrow keys have moved to; the Tab key lands on it. Back to the open tab after
  // the open tab changes.
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => setCursor(null), [state.activeTabId]);

  // When the strip scrolls, the open tab is brought into view. Only the strip moves: scrolling
  // the bar itself would shift the fixed title bar.
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('.tab[data-active="true"]');
    if (!list || !active) return;
    const a = active.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (a.left < l.left) list.scrollLeft -= l.left - a.left;
    else if (a.right > l.right) list.scrollLeft += a.right - l.right;
  }, [state.activeTabId, fit]);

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
      // Do all the tabs fit at their comfortable width, beside the New tab button?
      const bar = list.parentElement;
      const add = bar?.querySelector<HTMLElement>(".tab-new");
      const room = (bar?.clientWidth ?? 0) - (add ? add.offsetWidth + 4 : 0);
      const count = list.children.length;
      setFit(
        count * COMFORT_TAB_PX <= room
          ? "comfy"
          : count * FLOOR_TAB_PX <= room
            ? "tight"
            : (count - 1) * ICON_TAB_PX + FLOOR_TAB_PX <= room
              ? "icons"
              : "scroll",
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    if (list.parentElement) observer.observe(list.parentElement);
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
    <div className="tabs" role="tablist" aria-label="Tabs" data-fit={fit}>
      <div
        className="tab-list"
        ref={listRef}
        onWheel={(e) => {
          // A wheel turn over the strip scrolls it sideways when tabs overflow.
          const list = listRef.current;
          if (list && !e.deltaX && e.deltaY && list.scrollWidth > list.clientWidth)
            list.scrollLeft += e.deltaY;
        }}
      >
        {tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            active={tab.id === state.activeTabId}
            narrow={narrow}
            iconic={(fit === "icons" || fit === "scroll") && tab.id !== state.activeTabId}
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
  iconic,
  focusable,
  dragX,
  onPointerDown,
  onMoveFocus,
}: {
  tab: ChromeTab;
  active: boolean;
  narrow: boolean;
  iconic: boolean;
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
      data-iconic={iconic}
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
