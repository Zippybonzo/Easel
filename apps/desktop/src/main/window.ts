import { join } from "node:path";
import {
  DESKTOP_SIDEBAR_SEGMENT,
  type DesktopCommand,
  type DesktopNotification,
  type DesktopPageState,
  type DesktopUnread,
} from "@easel/desktop-bridge";
import { BrowserWindow, type WebContents, app, screen } from "electron";
import {
  CHROME_CHANNELS,
  type ChromeState,
  type ChromeUser,
  type Result,
  type ServerInfo,
  TITLEBAR_HEIGHT,
  type Theme,
} from "../shared/ipc";
import { CANCELLED, probe, signInInWindow, signInWithPassword, signOut } from "./auth";
import { UnreadLedger } from "./badge";
import { Notifier } from "./notify";
import { pruneSnapshots, warmConnection } from "./session";
import { SpotlightIndex } from "./spotlight";
import { pageIdFromPath } from "./spotlight-items";
import { settings } from "./store";
import { THEME_BACKGROUND, Tab, type TabHost, newTabId } from "./tabs";
import { sendToUpdateCard } from "./update-card";
import { currentJustUpdated, currentUpdate } from "./updater";
import { moveId, neighbourAfterClose, parseDeepLink, parseServerInput, safePath } from "./urls";

/** The title bar's own colour, per theme: Notion's warm grey, a step off the page. */
const BAR_BACKGROUND: Record<Theme, string> = {
  light: "#f7f7f5",
  dark: "#202020",
  amoled: "#0a0a0a",
};
const BAR_SYMBOLS: Record<Theme, string> = {
  light: "#37352f",
  dark: "#e6e6e6",
  amoled: "#e6e6e6",
};

/** How many closed tabs ⌘⇧T can bring back. */
const CLOSED_MEMORY = 20;
/** A fresh tab is made ahead of time once things settle, so ⌘T opens one instantly. */
const SPARE_DELAY_MS = 3000;

/** Room the page keeps beside the shared sidebar, however wide it's dragged. */
const MIN_PAGE_WIDTH = 360;

/**
 * The title bar's cluster over the sidebar on a Mac, in window pixels (the chrome isn't zoomed).
 * It's the traffic-light inset (styles.css `--lights`), then the bar buttons (collapse, search,
 * inbox, New page; the Menu button is Windows and Linux only), their 1px gaps and 6px of right
 * padding (`.titlebar-cluster`). The sidebar can't be narrower than this, or the divider and the
 * sidebar's edge part ways. Keep these in step with styles.css.
 */
const BAR_BUTTON_PX = 28;
const BAR_GAP_PX = 1;
const BAR_PADDING_RIGHT_PX = 6;
const BAR_BUTTONS_DARWIN = 4;
const LIGHTS_PX = 80;
const LIGHTS_FULLSCREEN_PX = 10;

/** The narrowest the sidebar can be on this platform, given the title bar's cluster. */
function clusterMinWidth(fullscreen: boolean): number {
  if (process.platform !== "darwin") return 0;
  const lights = fullscreen ? LIGHTS_FULLSCREEN_PX : LIGHTS_PX;
  const gaps = BAR_GAP_PX * (BAR_BUTTONS_DARWIN - 1);
  return lights + BAR_BUTTON_PX * BAR_BUTTONS_DARWIN + gaps + BAR_PADDING_RIGHT_PX;
}

/** Whether a saved window rectangle still overlaps a screen (a monitor may have been unplugged). */
function onSomeDisplay(rect: { x: number; y: number; width: number; height: number }): boolean {
  return screen
    .getAllDisplays()
    .some(
      ({ workArea: a }) =>
        rect.x < a.x + a.width &&
        rect.x + rect.width > a.x &&
        rect.y < a.y + a.height &&
        rect.y + rect.height > a.y,
    );
}

/**
 * The window: the chrome (title bar and sign-in screen) as its own page, and below the bar, the
 * shared sidebar's view and beside it the active tab's. Owns the tabs and the sidebar, signs in
 * and out, and keeps the chrome's state.
 */
export class MainWindow implements TabHost {
  readonly win: BrowserWindow;
  private phase: ChromeState["phase"] = "boot";
  private tabs: Tab[] = [];
  private activeId: string | null = null;
  private spare: Tab | null = null;
  /**
   * The window's sidebars, shared by every tab (packages/desktop-bridge), each a view of its own:
   * the workspace's at /w/<slug>/desktop-sidebar, and Mail's at /mail/desktop-sidebar while the
   * tab on screen is in Mail. Only for servers that draw tabs without one (`shared`).
   */
  private workspaceSidebar: Tab | null = null;
  private mailSidebar: Tab | null = null;
  private sidebarSlug: string | null = settings().get("sidebarWorkspace");
  /** Sidebars with something open past their edge (see sidebarOverlayChanged). */
  private overlaid = new Set<Tab>();
  private shared = settings().get("sharedSidebar");
  private spareTimer: NodeJS.Timeout | null = null;
  private closed: string[] = [];
  private user: ChromeUser | null = null;
  private currentTheme: Theme = settings().get("theme");
  private unread = new UnreadLedger();
  readonly spotlight = new SpotlightIndex();
  private notifier: Notifier;
  private broadcastQueued = false;
  private endingSession = false;
  quitting = false;

  constructor() {
    const saved = settings().get("bounds");
    // A saved position only counts while it's on a screen that's still there; otherwise the
    // window centres.
    const place =
      saved?.x !== undefined &&
      saved.y !== undefined &&
      onSomeDisplay({ x: saved.x, y: saved.y, width: saved.width, height: saved.height })
        ? { x: saved.x, y: saved.y }
        : null;
    const work = screen.getPrimaryDisplay().workAreaSize;
    const mac = process.platform === "darwin";
    this.win = new BrowserWindow({
      width: saved?.width ?? Math.min(1440, Math.round(work.width * 0.85)),
      height: saved?.height ?? Math.min(920, Math.round(work.height * 0.85)),
      x: place?.x,
      y: place?.y,
      minWidth: 720,
      minHeight: 480,
      show: false,
      title: "Easel",
      backgroundColor: BAR_BACKGROUND[this.currentTheme],
      titleBarStyle: "hidden",
      ...(mac
        ? { trafficLightPosition: { x: 16, y: (TITLEBAR_HEIGHT - 14) / 2 } }
        : {
            titleBarOverlay: {
              color: BAR_BACKGROUND[this.currentTheme],
              symbolColor: BAR_SYMBOLS[this.currentTheme],
              height: TITLEBAR_HEIGHT,
            },
          }),
      icon:
        process.platform === "linux"
          ? join(process.resourcesPath, "resources/icon.png")
          : undefined,
      webPreferences: {
        preload: join(__dirname, "../preload/chrome.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        // The chrome paints its first frame in the theme the pages had last time, not light
        // and then dark a moment later.
        additionalArguments: [`--easel-theme=${this.currentTheme}`],
      },
    });
    if (saved?.maximized) this.win.maximize();

    this.notifier = new Notifier(
      () => this.win,
      (path) => this.openFromNotification(path),
    );

    this.win.once("ready-to-show", () => this.win.show());
    this.win.on("resize", () => this.layout());
    // Full screen hides the traffic lights, which narrows the Mac's bar cluster and so the sidebar's
    // minimum; the views have to move with it, not just the chrome.
    const fullScreenChanged = () => {
      this.layout();
      this.queueBroadcast();
    };
    this.win.on("enter-full-screen", fullScreenChanged);
    this.win.on("leave-full-screen", fullScreenChanged);
    this.win.on("focus", () => {
      this.spotlight.nudge();
      this.queueBroadcast();
      this.active()?.contents?.focus();
    });
    this.win.on("blur", () => {
      this.queueBroadcast();
      void this.active()?.capture();
    });
    for (const event of ["resize", "move", "maximize", "unmaximize"] as const)
      this.win.on(event as "resize", () => this.saveBounds());

    if (process.env.ELECTRON_RENDERER_URL) void this.win.loadURL(process.env.ELECTRON_RENDERER_URL);
    else void this.win.loadFile(join(__dirname, "../renderer/index.html"));
  }

  // ----- Booting, signing in and out ------------------------------------------------------

  /**
   * Shows last session's tabs at once (their pictures stand in until each page is ready) and
   * checks the session alongside, rather than making everyone wait on the network first.
   * A server that doesn't answer like Easel right now (a proxy's error page, a restart) is
   * treated as unreachable when there are tabs to keep: the tabs stay, and a server that was Easel
   * never signs anyone out. With no tabs to keep, that answer goes to sign-in.
   */
  async boot(): Promise<void> {
    const server = settings().get("server");
    if (!server) {
      this.setPhase("login");
      return;
    }
    warmConnection(server.url);
    const savedTabs = settings().get("tabs");
    if (savedTabs.length) {
      this.restoreTabs();
      this.setPhase("app");
    }
    const who = await probe(server.url);
    if (who.kind === "signed-in") {
      this.user = who.user;
      if (this.phase !== "app") {
        this.restoreTabs();
        this.setPhase("app");
      }
    } else if (who.kind === "unreachable" || (who.kind === "not-easel" && savedTabs.length)) {
      // Offline, or not answering (a proxy or SSO page) with tabs to keep: keep them; each draws
      // "Can't reach" with a retry until the server's back. With no saved tabs, a not-Easel answer
      // goes to sign-in as before, rather than an empty app with no user.
      if (this.phase !== "app") {
        this.restoreTabs();
        this.setPhase("app");
      }
    } else {
      this.toLogin();
    }
    this.queueBroadcast();
  }

  async checkServer(input: string): Promise<Result<{ server: ServerInfo; invite: string | null }>> {
    const parsed = parseServerInput(input);
    if (!parsed)
      return {
        ok: false,
        error: {
          title: "That isn’t a server address",
          message: "Enter the address you use for Easel in your browser, like easel.example.com.",
        },
      };
    const who = await probe(parsed.origin);
    if (who.kind === "unreachable")
      return {
        ok: false,
        error: {
          title: `Can’t reach ${parsed.host}`,
          message: "Check the address and your connection, then try again.",
        },
      };
    if (who.kind === "not-easel")
      return {
        ok: false,
        error: {
          title: "That doesn’t look like Easel",
          message: `${parsed.host} answered, but not the way an Easel server does. Check the address.`,
        },
      };
    const server: ServerInfo = { url: parsed.origin, host: parsed.host };
    this.useServer(server);
    warmConnection(server.url);
    // Already signed in there (a session from before): straight in.
    if (who.kind === "signed-in" && !parsed.invite) {
      this.user = who.user;
      this.enterApp();
    }
    return { ok: true, server, invite: parsed.invite };
  }

  async passwordSignIn(login: string, password: string): Promise<Result> {
    const server = settings().get("server");
    if (!server) return { ok: false, error: { title: "Choose a server first", message: "" } };
    const result = await signInWithPassword(server.url, login, password);
    if (result.ok) await this.afterSignIn(server);
    return result;
  }

  async windowSignIn(path: string): Promise<Result> {
    const server = settings().get("server");
    if (!server) return { ok: false, error: { title: "Choose a server first", message: "" } };
    const result = await signInInWindow(this.win, server.url, path);
    if (result.ok) await this.afterSignIn(server);
    else if (result.error === CANCELLED) return { ok: false, error: { title: "", message: "" } };
    return result;
  }

  private async afterSignIn(server: ServerInfo) {
    const who = await probe(server.url);
    if (who.kind === "signed-in") this.user = who.user;
    this.enterApp();
  }

  private enterApp() {
    if (!this.tabs.length) this.restoreTabs();
    this.setPhase("app");
    this.win.focus();
    const server = settings().get("server");
    if (server) this.spotlight.start(server.url, server.host);
    const link = this.pendingLink;
    this.pendingLink = null;
    if (link) this.openExternalLink(link);
  }

  private useServer(server: ServerInfo) {
    const previous = settings().get("server");
    if (previous && previous.url !== server.url) {
      // Another server's tabs mean nothing here, and its pages leave Spotlight.
      this.closeAllTabs();
      void this.spotlight.clear();
      settings().set("tabs", []);
      settings().set("activeTabId", null);
    }
    settings().set("server", server);
    const recent = [
      server,
      ...settings()
        .get("recentServers")
        .filter((s) => s.url !== server.url),
    ];
    settings().set("recentServers", recent.slice(0, 5));
    this.queueBroadcast();
  }

  forgetServer(url: string) {
    settings().set(
      "recentServers",
      settings()
        .get("recentServers")
        .filter((s) => s.url !== url),
    );
    if (settings().get("server")?.url === url) settings().set("server", null);
    this.queueBroadcast();
  }

  /** Back to choosing a server (the sign-in screen's "Use another server"). */
  clearServer() {
    settings().set("server", null);
    this.queueBroadcast();
  }

  async signOut(): Promise<void> {
    const server = settings().get("server");
    if (server) await signOut(server.url);
    this.toLogin();
  }

  /** A tab landed on /login: if the server agrees we're signed out, go back to sign-in. */
  sessionMaybeEnded(): void {
    const server = settings().get("server");
    if (!server || this.endingSession) return;
    this.endingSession = true;
    void probe(server.url)
      .then((who) => {
        if (who.kind === "signed-out") this.toLogin();
      })
      .finally(() => {
        this.endingSession = false;
      });
  }

  private toLogin() {
    this.user = null;
    this.closeAllTabs();
    // Someone else may sign in next; they shouldn't get these tabs, or the sidebar of the
    // workspace these were in.
    settings().set("tabs", []);
    settings().set("activeTabId", null);
    this.sidebarSlug = null;
    settings().set("sidebarWorkspace", null);
    pruneSnapshots([]);
    void this.spotlight.clear();
    this.setPhase("login");
  }

  private setPhase(phase: ChromeState["phase"]) {
    this.phase = phase;
    this.layout();
    this.queueBroadcast();
    if (phase === "app") {
      this.scheduleSpare();
      this.syncSidebar();
    }
  }

  // ----- Tabs -------------------------------------------------------------------------------

  origin(): string {
    return settings().get("server")?.url ?? "";
  }

  theme(): Theme {
    return this.currentTheme;
  }

  private active(): Tab | null {
    return this.tabs.find((t) => t.id === this.activeId) ?? null;
  }

  private restoreTabs() {
    const saved = settings().get("tabs");
    if (!this.tabs.length) {
      this.tabs = saved.map((s) => new Tab(s.id, s.path, this, s));
      if (!this.tabs.length) this.tabs = [new Tab(newTabId(), "/", this)];
      pruneSnapshots(this.tabs.map((t) => t.id));
    }
    const wanted = settings().get("activeTabId");
    this.activate(this.tabs.some((t) => t.id === wanted) ? wanted! : this.tabs[0]!.id);
  }

  openTab(path: string, options: { background?: boolean; after?: Tab } = {}): void {
    const safe = safePath(path) ?? "/";
    const tab = this.takeSpare(safe) ?? new Tab(newTabId(), safe, this);
    // Opened from the sidebar: beside the tab on screen.
    const after = options.after && this.isSidebar(options.after) ? this.active() : options.after;
    const anchor = after ? this.tabs.indexOf(after) : this.tabs.length - 1;
    this.tabs.splice(anchor === -1 ? this.tabs.length : anchor + 1, 0, tab);
    if (options.background) {
      tab.wake();
      this.attach(tab);
      this.persistTabs();
      this.queueBroadcast();
    } else this.activate(tab.id);
    this.scheduleSpare();
  }

  newTab(): void {
    this.openTab("/");
  }

  activate(id: string): void {
    const next = this.tabs.find((t) => t.id === id);
    if (!next) return;
    const previous = this.active();
    if (previous && previous !== next) {
      void previous.capture();
      previous.view?.setVisible(false);
    }
    this.activeId = id;
    next.wake();
    this.attach(next);
    this.syncSidebar();
    this.layout();
    next.contents?.focus();
    this.persistTabs();
    this.queueBroadcast();
  }

  closeTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    if (this.tabs.length === 1) {
      // The last tab goes home rather than leaving an empty window.
      tab.send({ type: "navigate", path: "/" });
      if (!tab.ready) tab.contents?.loadURL(`${this.origin()}/`).catch(() => {});
      return;
    }
    const nextId =
      this.activeId === id
        ? neighbourAfterClose(
            this.tabs.map((t) => t.id),
            id,
          )
        : null;
    this.closed = [tab.path, ...this.closed].slice(0, CLOSED_MEMORY);
    this.tabs = this.tabs.filter((t) => t !== tab);
    this.detach(tab);
    tab.destroy();
    tab.forgetSnapshot();
    this.unread.forget(tab.id);
    if (nextId) this.activate(nextId);
    this.persistTabs();
    this.queueBroadcast();
  }

  closeActiveTab(): void {
    if (this.activeId) this.closeTab(this.activeId);
  }

  reopenClosedTab(): void {
    const path = this.closed.shift();
    if (path) this.openTab(path);
  }

  moveTab(id: string, toIndex: number): void {
    const order = moveId(
      this.tabs.map((t) => t.id),
      id,
      toIndex,
    );
    this.tabs = order.map((x) => this.tabs.find((t) => t.id === x)!);
    this.persistTabs();
    this.queueBroadcast();
  }

  /** ⌘1–⌘8 pick a tab by position; ⌘9 is always the last, as in browsers. */
  selectTabAt(index: number): void {
    const tab = index >= 8 ? this.tabs.at(-1) : this.tabs[index];
    if (tab) this.activate(tab.id);
  }

  cycleTab(step: 1 | -1): void {
    if (this.tabs.length < 2) return;
    const index = this.tabs.findIndex((t) => t.id === this.activeId);
    const next = this.tabs[(index + step + this.tabs.length) % this.tabs.length]!;
    this.activate(next.id);
  }

  duplicateTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (tab) this.openTab(tab.path, { after: tab });
  }

  closeOtherTabs(id: string): void {
    if (this.activeId !== id && this.tabs.some((t) => t.id === id)) this.activate(id);
    for (const tab of [...this.tabs]) if (tab.id !== id) this.closeTab(tab.id);
  }

  /** How many tabs sit to one side of a tab. */
  tabsBeside(id: string, side: "left" | "right"): number {
    const index = this.tabs.findIndex((t) => t.id === id);
    if (index < 0) return 0;
    return side === "left" ? index : this.tabs.length - index - 1;
  }

  closeTabsBeside(id: string, side: "left" | "right"): void {
    const index = this.tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    const doomed = side === "left" ? this.tabs.slice(0, index) : this.tabs.slice(index + 1);
    // Keep the clicked tab on screen if the one showing is about to go.
    if (doomed.some((t) => t.id === this.activeId)) this.activate(id);
    for (const tab of doomed) this.closeTab(tab.id);
  }

  retryTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    // The sidebar comes back with its tab.
    for (const sidebar of this.sidebars())
      if (sidebar.failed) {
        sidebar.failed = null;
        sidebar.contents?.reload();
      }
    tab.failed = null;
    if (tab.contents) tab.contents.reload();
    else tab.wake();
    this.queueBroadcast();
  }

  reload(): void {
    const tab = this.active();
    if (!tab) return;
    tab.failed = null;
    tab.contents?.reload();
  }

  back(): void {
    this.step(-1);
    this.active()?.contents?.focus();
  }

  forward(): void {
    this.step(1);
    this.active()?.contents?.focus();
  }

  /**
   * By index, not goBack(): Chromium skips entries a page added without a click in it, and a
   * sidebar click happens in the sidebar's view, so every page opened from it would be skipped.
   */
  private step(by: 1 | -1) {
    const history = this.active()?.contents?.navigationHistory;
    if (!history) return;
    const to = history.getActiveIndex() + by;
    if (to >= 0 && to < history.length()) history.goToIndex(to);
  }

  command(command: DesktopCommand): void {
    if (command.type === "toggle-sidebar") {
      this.toggleSidebar();
      this.active()?.contents?.focus();
      return;
    }
    const tab = this.active();
    if (!tab) return;
    // In Mail, New page is a new email (the tab's), and the inbox is the workspace's.
    if (command.type === "inbox" && this.sidebarKind() === "mail") {
      const slug = tab.workspaceSlug ?? this.sidebarSlug;
      if (slug) this.navigateActive(`/w/${encodeURIComponent(slug)}/inbox`);
      return;
    }
    // New page and Inbox are the workspace sidebar's, when there's one to do them.
    if (
      (command.type === "new-page" || command.type === "inbox") &&
      this.sidebarKind() === "workspace" &&
      this.sidebarLive()
    ) {
      const closed = settings().get("sidebarCollapsed");
      if (command.type === "inbox" && closed) {
        // Nowhere for the panel to sit: the inbox screen, in the tab.
        const slug = tab.workspaceSlug ?? this.sidebarSlug;
        if (slug) this.navigateActive(`/w/${encodeURIComponent(slug)}/inbox`);
        return;
      }
      this.sidebar!.send(command);
      if (command.type === "inbox") this.sidebar!.contents?.focus();
      else tab.contents?.focus();
      return;
    }
    tab.send(command);
    // Keyboard focus belongs to the page after a title bar button, not to the bar.
    tab.contents?.focus();
  }

  openDevTools(): void {
    this.active()?.contents?.openDevTools({ mode: "detach" });
  }

  zoom(step: 1 | -1 | 0): void {
    const level = step === 0 ? 0 : Math.max(-3, Math.min(4, settings().get("zoom") + step));
    settings().set("zoom", level);
    for (const tab of this.tabs) tab.contents?.setZoomLevel(level);
    for (const sidebar of this.sidebars()) sidebar.contents?.setZoomLevel(level);
    this.layout();
    this.queueBroadcast();
  }

  /** Finds the tab for a webContents (a page reporting in through the bridge). */
  tabFor(contents: WebContents): Tab | null {
    if (this.spare?.contents === contents) return this.spare;
    const sidebar = this.sidebars().find((s) => s.contents === contents);
    if (sidebar) return sidebar;
    return this.tabs.find((t) => t.contents === contents) ?? null;
  }

  private attach(tab: Tab) {
    const view = tab.view;
    if (!view) return;
    if (!this.win.contentView.children.includes(view)) this.win.contentView.addChildView(view);
    const level = settings().get("zoom");
    if (level) view.webContents.setZoomLevel(level);
  }

  private detach(tab: Tab) {
    if (tab.view && this.win.contentView.children.includes(tab.view))
      this.win.contentView.removeChildView(tab.view);
  }

  private closeAllTabs() {
    for (const tab of this.tabs) {
      this.detach(tab);
      tab.destroy();
    }
    if (this.spare) {
      this.detach(this.spare);
      this.spare.destroy();
      this.spare = null;
    }
    this.dropSidebar();
    this.tabs = [];
    this.activeId = null;
  }

  /**
   * Lays the views out under the title bar. Only the active tab is visible, and only once it's
   * ready (or has failed, when the chrome draws the offline screen instead).
   */
  private layout() {
    const [width, height] = this.win.getContentSize();
    const below = Math.max(0, height - TITLEBAR_HEIGHT);
    const side = this.sidebarSpace(width);
    const bounds = { x: side, y: TITLEBAR_HEIGHT, width: Math.max(0, width - side), height: below };
    const current = this.sidebar;
    const overlay = !!current && this.overlaid.has(current);
    for (const sidebar of this.sidebars()) {
      if (!sidebar.view) continue;
      const show = sidebar === current && this.phase === "app" && side > 0 && this.sidebarLive();
      // Over the whole window while something in it needs the room; see-through past its edge.
      sidebar.view.setBounds({
        x: 0,
        y: TITLEBAR_HEIGHT,
        width: show && overlay ? width : Math.max(side, 1),
        height: below,
      });
      sidebar.view.setVisible(show);
      if (show && overlay) this.win.contentView.addChildView(sidebar.view);
    }
    for (const tab of this.tabs) {
      if (!tab.view) continue;
      tab.view.setBounds(bounds);
      const show = this.phase === "app" && tab.id === this.activeId && tab.ready && !tab.failed;
      tab.view.setVisible(show);
    }
    this.spare?.view?.setBounds(bounds);
  }

  // ----- The shared sidebar -----------------------------------------------------------------

  /** Which sidebar goes with the tab on screen: Mail's in Mail, else the workspace's. */
  private sidebarKind(): "workspace" | "mail" {
    return /^\/mail(?:[/?#]|$)/.test(this.active()?.path ?? "") ? "mail" : "workspace";
  }

  /** The sidebar beside the tab on screen. */
  private get sidebar(): Tab | null {
    return this.sidebarKind() === "mail" ? this.mailSidebar : this.workspaceSidebar;
  }

  private sidebars(): Tab[] {
    return [this.workspaceSidebar, this.mailSidebar].filter((s): s is Tab => !!s);
  }

  private isSidebar(tab: Tab): boolean {
    return tab === this.workspaceSidebar || tab === this.mailSidebar;
  }

  /** The sidebar has drawn itself and can be shown. */
  private sidebarLive(): boolean {
    const sidebar = this.sidebar;
    return !!sidebar?.ready && sidebar.shell === "sidebar" && !sidebar.failed;
  }

  /**
   * How much of the window's width the sidebar takes, in window pixels (0 when closed). Never
   * narrower than the title bar's cluster on a Mac, so the sidebar's view, the bar's divider and
   * the tab content all start at the same x. The page's own width is kept as it was dragged.
   */
  private sidebarSpace(windowWidth: number): number {
    if (!this.shared || this.phase !== "app" || settings().get("sidebarCollapsed")) return 0;
    const sidebar = this.sidebar;
    const zoom = sidebar?.contents?.getZoomFactor() ?? 1;
    // Mail's is a fixed width; the workspace's is dragged, and remembered.
    const css =
      this.sidebarKind() === "mail" ? sidebar?.sidebarWidth || 248 : settings().get("sidebarWidth");
    const cluster = clusterMinWidth(this.win.isFullScreen());
    const wanted = Math.max(Math.round(css * zoom), cluster);
    // The page's minimum gives way to the cluster's: in a narrow window the sidebar keeps the
    // bar's buttons inside the divider, and the page takes the rest.
    const cap = Math.max(windowWidth - MIN_PAGE_WIDTH, cluster);
    return Math.max(0, Math.min(wanted, cap));
  }

  private makeSidebar(path: string): Tab {
    const sidebar = new Tab(`sidebar-${newTabId()}`, path, this, undefined, "sidebar");
    sidebar.wake();
    this.attach(sidebar);
    sidebar.view?.setVisible(false);
    return sidebar;
  }

  /**
   * Makes the sidebar the tab on screen needs, or points it at the right workspace. Until a page
   * has said which workspace it's in, the workspace's waits (the first launch's first tab says
   * so within a moment).
   */
  private syncSidebar() {
    if (this.phase !== "app" || !this.origin() || !this.shared) return;
    if (this.sidebarKind() === "mail") {
      this.mailSidebar ??= this.makeSidebar(`/mail/${DESKTOP_SIDEBAR_SEGMENT}`);
    } else {
      const slug = this.active()?.workspaceSlug ?? this.sidebarSlug;
      if (!slug) return;
      const path = `/w/${encodeURIComponent(slug)}/${DESKTOP_SIDEBAR_SEGMENT}`;
      if (!this.workspaceSidebar) this.workspaceSidebar = this.makeSidebar(path);
      else if (slug !== this.sidebarSlug) {
        this.workspaceSidebar.load(path);
        this.workspaceSidebar.toldPath = null;
      }
      if (slug !== this.sidebarSlug) {
        this.sidebarSlug = slug;
        settings().set("sidebarWorkspace", slug);
      }
    }
    this.tellSidebarWhere();
  }

  /** The sidebar highlights what the tab on screen shows. */
  private tellSidebarWhere() {
    const sidebar = this.sidebar;
    const path = this.active()?.path;
    if (!sidebar?.bridged || !path || path === sidebar.toldPath) return;
    sidebar.toldPath = path;
    sidebar.send({ type: "active-path", path });
  }

  private dropSidebar() {
    for (const sidebar of this.sidebars()) {
      this.detach(sidebar);
      sidebar.destroy();
    }
    this.workspaceSidebar = null;
    this.mailSidebar = null;
    this.overlaid.clear();
  }

  /** What a page drew tells whether this server shares one sidebar between tabs. */
  private learnShell(tab: Tab) {
    if (this.isSidebar(tab) || !tab.shell) return;
    const shared = tab.shell === "tab";
    if (shared === this.shared) return;
    this.shared = shared;
    settings().set("sharedSidebar", shared);
    if (shared) this.syncSidebar();
    else this.dropSidebar();
    this.layout();
  }

  toggleSidebar(): void {
    if (!this.shared) {
      this.active()?.send({ type: "toggle-sidebar" });
      return;
    }
    settings().set("sidebarCollapsed", !settings().get("sidebarCollapsed"));
    this.overlaid.clear();
    this.layout();
    this.queueBroadcast();
  }

  /** The sidebar has a menu, dialog or panel open, or is being dragged wider. */
  sidebarOverlayChanged(tab: Tab, open: boolean): void {
    if (!this.isSidebar(tab) || open === this.overlaid.has(tab)) return;
    if (open) this.overlaid.add(tab);
    else this.overlaid.delete(tab);
    if (tab !== this.sidebar) return;
    this.layout();
    // Closed: the keyboard goes back to the page, unless the sidebar's keeping it.
    if (!open && !this.sidebar?.contents?.isFocused()) this.active()?.contents?.focus();
  }

  navigateActive(path: string): void {
    const tab = this.active();
    const safe = safePath(path);
    if (!tab || !safe) return;
    tab.send({ type: "navigate", path: safe });
    tab.contents?.focus();
  }

  /**
   * A command a page handed over (bridge `dispatch`), routed to the view it belongs to: the
   * sidebar's clicks go to the tab on screen, a tab's New page and Inbox to the sidebar, events
   * across to the other side.
   */
  dispatchFrom(from: Tab, command: DesktopCommand): void {
    const fromSidebar = this.isSidebar(from);
    switch (command.type) {
      case "toggle-sidebar":
        this.toggleSidebar();
        return;
      case "event": {
        // Some only pass between the sidebar and the tab on screen (Mail's state and clicks).
        const active = this.active();
        if (command.activeOnly) {
          if (fromSidebar) {
            if (from === this.sidebar) active?.send(command);
          } else if (from === active) this.sidebar?.send(command);
          return;
        }
        if (fromSidebar) for (const tab of this.tabs) tab.send(command);
        else for (const sidebar of this.sidebars()) sidebar.send(command);
        return;
      }
      case "navigate": {
        if (!fromSidebar) return;
        const tab = this.active();
        const path = safePath(command.path);
        if (!tab || !path) return;
        tab.send({ type: "navigate", path, ...(command.intent ? { intent: command.intent } : {}) });
        tab.contents?.focus();
        return;
      }
      case "quick-find":
      case "settings":
      case "shortcuts":
        if (fromSidebar) this.command(command);
        return;
      case "new-page":
      case "inbox":
        if (!fromSidebar) this.command(command);
        return;
    }
  }

  // ----- The spare tab ----------------------------------------------------------------------

  private scheduleSpare() {
    if (this.spareTimer) clearTimeout(this.spareTimer);
    this.spareTimer = setTimeout(() => {
      this.spareTimer = null;
      if (this.spare || this.phase !== "app" || !this.origin()) return;
      const spare = new Tab(newTabId(), "/", this);
      spare.wake();
      this.attach(spare);
      spare.view?.setVisible(false);
      spare.view?.setBounds(this.win.getContentBounds());
      this.spare = spare;
      this.layout();
    }, SPARE_DELAY_MS);
  }

  /** Hands over the warmed-up spare when it's ready and on this server. */
  private takeSpare(path: string): Tab | null {
    const spare = this.spare;
    if (!spare?.ready || !spare.bridged || spare.failed || !spare.contents) return null;
    this.spare = null;
    // It sits at home; anywhere else is a client-side hop away, without a reload. Should the
    // hop not happen (the page busy, or mid-reload), load it the ordinary way.
    if (path !== "/") {
      const home = spare.path;
      spare.send({ type: "navigate", path });
      setTimeout(() => {
        if (spare.contents && spare.path === home) spare.load(path);
      }, 2500);
    }
    return spare;
  }

  // ----- Pages reporting in -----------------------------------------------------------------

  changed(tab: Tab): void {
    if (tab === this.spare) return;
    if (this.isSidebar(tab)) {
      this.layout();
      this.queueBroadcast();
      return;
    }
    if (tab.id === this.activeId) {
      // Into Mail or out of it, the sidebar beside it changes.
      this.syncSidebar();
      this.layout();
    }
    this.persistTabsSoon();
    this.queueBroadcast();
  }

  pageState(tab: Tab, state: Partial<DesktopPageState>): void {
    if (this.isSidebar(tab)) {
      const firstWord = !tab.bridged;
      tab.applyPage(state);
      if (state.sidebarWidth && tab === this.workspaceSidebar)
        settings().set("sidebarWidth", state.sidebarWidth);
      if (firstWord) tab.toldPath = null;
      this.tellSidebarWhere();
      this.layout();
      this.queueBroadcast();
      return;
    }
    tab.applyPage(state);
    this.learnShell(tab);
    if (tab.id === this.activeId && state.workspaceSlug) this.syncSidebar();
    if (state.workspaceSlug !== undefined || state.title !== undefined) this.persistTabsSoon();
    if (state.workspaceName) this.spotlight.workspace(state.workspaceName);
    // A page named itself: it's one Spotlight should know, under its current name.
    const pageId = state.title && tab.namedByPage ? pageIdFromPath(tab.path) : null;
    if (pageId) this.spotlight.visited({ pageId, title: tab.title, kind: "page" });
  }

  setTheme(theme: Theme): void {
    if (theme === this.currentTheme) return;
    this.currentTheme = theme;
    settings().set("theme", theme);
    // The OS theme is left alone: pages on "System" read it, and setting it from them would
    // pin it to whatever they said first.
    this.win.setBackgroundColor(BAR_BACKGROUND[theme]);
    if (process.platform !== "darwin")
      this.win.setTitleBarOverlay({
        color: BAR_BACKGROUND[theme],
        symbolColor: BAR_SYMBOLS[theme],
        height: TITLEBAR_HEIGHT,
      });
    for (const tab of [...this.tabs, ...(this.spare ? [this.spare] : [])])
      tab.view?.setBackgroundColor(THEME_BACKGROUND[theme]);
    this.queueBroadcast();
  }

  reportUnread(tab: Tab, unread: DesktopUnread): void {
    this.unread.report(tab.id, tab.workspaceSlug, unread);
    this.notifier.setBadge(this.unread.badge());
    this.queueBroadcast();
  }

  notify(notification: DesktopNotification): void {
    this.notifier.show(notification);
  }

  /** A notification was clicked: the tab already there, else the active tab goes there. */
  private openFromNotification(path: string) {
    this.show();
    const existing = this.tabs.find((t) => t.path === path);
    if (existing) {
      this.activate(existing.id);
      return;
    }
    this.command({ type: "navigate", path });
  }

  show(): void {
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  /** easel:// links and URLs handed to a second launch. */
  /** A link from outside: Raycast, Shortcuts, a notification, the browser. See parseDeepLink. */
  openExternalLink(link: string): void {
    this.show();
    const target = parseDeepLink(link, this.origin());
    if (target.kind === "show") return;
    // Not signed in yet: it happens once we are.
    if (this.phase !== "app") {
      this.pendingLink = link;
      return;
    }
    switch (target.kind) {
      case "open":
        this.openTab(target.path);
        return;
      case "new-page":
        this.command({ type: "new-page" });
        return;
      case "search":
        this.command({ type: "quick-find" });
        return;
      case "agent": {
        const slug = this.active()?.workspaceSlug;
        const base = slug ? `/w/${encodeURIComponent(slug)}/ai` : "/";
        this.openTab(target.thread && slug ? `${base}/chat/${target.thread}` : base);
        return;
      }
    }
  }

  private pendingLink: string | null = null;

  // ----- Saving -----------------------------------------------------------------------------

  private persistTimer: NodeJS.Timeout | null = null;
  private persistTabsSoon() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistTabs();
    }, 1000);
  }

  private persistTabs() {
    if (this.phase !== "app") return;
    settings().set(
      "tabs",
      this.tabs.map((t) => ({ id: t.id, path: t.path, title: t.title, icon: t.icon })),
    );
    settings().set("activeTabId", this.activeId);
  }

  private saveBounds() {
    if (this.win.isDestroyed() || this.win.isFullScreen() || this.win.isMinimized()) return;
    const maximized = this.win.isMaximized();
    const bounds = maximized
      ? (settings().get("bounds") ?? this.win.getBounds())
      : this.win.getBounds();
    settings().set("bounds", { ...bounds, maximized });
  }

  /** Before quitting: a last picture of the tab on screen, and everything saved. */
  async prepareToQuit(): Promise<void> {
    this.persistTabs();
    await Promise.race([
      this.active()?.capture() ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);
    settings().flush();
  }

  // ----- The chrome's state -----------------------------------------------------------------

  state(): ChromeState {
    const active = this.active();
    // Same floor as sidebarSpace: a docked sidebar is never narrower than the title bar's cluster.
    const tabSidebarWidth = Math.round(
      (active?.sidebarWidth ?? 0) * (active?.contents?.getZoomFactor() ?? 1),
    );
    const undockedFloor =
      tabSidebarWidth > 0 ? Math.max(tabSidebarWidth, clusterMinWidth(this.win.isFullScreen())) : 0;
    const unread = this.unread.forWorkspace(active?.workspaceSlug ?? null, active?.id);
    return {
      phase: this.phase,
      platform: process.platform,
      appVersion: app.getVersion(),
      fullscreen: this.win.isFullScreen(),
      focused: this.win.isFocused(),
      theme: this.currentTheme,
      server: settings().get("server"),
      recentServers: settings().get("recentServers"),
      user: this.user,
      tabs: this.tabs.map((t) => t.toChrome()),
      activeTabId: this.activeId,
      canGoBack: active?.canGoBack ?? false,
      canGoForward: active?.canGoForward ?? false,
      sidebarShared: this.shared,
      ...(this.shared
        ? {
            sidebarCollapsed: settings().get("sidebarCollapsed"),
            sidebarWidth: this.sidebarSpace(this.win.getContentSize()[0]!),
            sidebarReady: this.sidebarLive(),
          }
        : {
            sidebarCollapsed: active?.sidebarCollapsed ?? false,
            sidebarWidth: undockedFloor,
            sidebarReady: true,
          }),
      unread: { inbox: unread.inbox, chat: unread.chatMentions },
      update: currentUpdate(),
      justUpdated: currentJustUpdated(),
    };
  }

  queueBroadcast(): void {
    if (this.broadcastQueued) return;
    this.broadcastQueued = true;
    queueMicrotask(() => {
      this.broadcastQueued = false;
      if (this.win.isDestroyed()) return;
      const state = this.state();
      this.win.webContents.send(CHROME_CHANNELS.state, state);
      sendToUpdateCard(state);
      const active = this.active();
      this.win.setTitle(this.phase === "app" && active ? `${active.title} – Easel` : "Easel");
    });
  }
}
