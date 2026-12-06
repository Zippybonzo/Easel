import { join } from "node:path";
import type {
  DesktopCommand,
  DesktopNotification,
  DesktopPageState,
  DesktopUnread,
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

/**
 * The window: the chrome (title bar and sign-in screen) as its own page, and below the bar, the
 * active tab's view. Owns the tabs, signs in and out, and keeps the chrome's state.
 */
export class MainWindow implements TabHost {
  readonly win: BrowserWindow;
  private phase: ChromeState["phase"] = "boot";
  private tabs: Tab[] = [];
  private activeId: string | null = null;
  private spare: Tab | null = null;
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
    const work = screen.getPrimaryDisplay().workAreaSize;
    const mac = process.platform === "darwin";
    this.win = new BrowserWindow({
      width: saved?.width ?? Math.min(1440, Math.round(work.width * 0.85)),
      height: saved?.height ?? Math.min(920, Math.round(work.height * 0.85)),
      x: saved?.x,
      y: saved?.y,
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
      },
    });
    if (saved?.maximized) this.win.maximize();

    this.notifier = new Notifier(
      () => this.win,
      (path) => this.openFromNotification(path),
    );

    this.win.once("ready-to-show", () => this.win.show());
    this.win.on("resize", () => this.layout());
    this.win.on("enter-full-screen", () => this.queueBroadcast());
    this.win.on("leave-full-screen", () => this.queueBroadcast());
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
    } else if (who.kind === "unreachable") {
      // Offline: keep the tabs; each draws "Can't reach" with a retry until the server's back.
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
    // Someone else may sign in next; they shouldn't get these tabs.
    settings().set("tabs", []);
    settings().set("activeTabId", null);
    pruneSnapshots([]);
    void this.spotlight.clear();
    this.setPhase("login");
  }

  private setPhase(phase: ChromeState["phase"]) {
    this.phase = phase;
    this.layout();
    this.queueBroadcast();
    if (phase === "app") this.scheduleSpare();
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
    const anchor = options.after ? this.tabs.indexOf(options.after) : this.tabs.length - 1;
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
    const history = this.active()?.contents?.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  forward(): void {
    const history = this.active()?.contents?.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  command(command: DesktopCommand): void {
    const tab = this.active();
    if (!tab) return;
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
  }

  /** Finds the tab for a webContents (a page reporting in through the bridge). */
  tabFor(contents: WebContents): Tab | null {
    if (this.spare?.contents === contents) return this.spare;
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
    this.tabs = [];
    this.activeId = null;
  }

  /**
   * Lays the views out under the title bar. Only the active tab is visible, and only once it's
   * ready (or has failed, when the chrome draws the offline screen instead).
   */
  private layout() {
    const [width, height] = this.win.getContentSize();
    const bounds = {
      x: 0,
      y: TITLEBAR_HEIGHT,
      width,
      height: Math.max(0, height - TITLEBAR_HEIGHT),
    };
    for (const tab of this.tabs) {
      if (!tab.view) continue;
      tab.view.setBounds(bounds);
      const show = this.phase === "app" && tab.id === this.activeId && tab.ready && !tab.failed;
      tab.view.setVisible(show);
    }
    this.spare?.view?.setBounds(bounds);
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
    if (tab.id === this.activeId) this.layout();
    this.persistTabsSoon();
    this.queueBroadcast();
  }

  pageState(tab: Tab, state: Partial<DesktopPageState>): void {
    tab.applyPage(state);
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
    const unread = this.unread.forWorkspace(active?.workspaceSlug ?? null);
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
      sidebarCollapsed: active?.sidebarCollapsed ?? false,
      sidebarWidth: Math.round(
        (active?.sidebarWidth ?? 0) * (active?.contents?.getZoomFactor() ?? 1),
      ),
      unread: { inbox: unread.inbox, chat: unread.chatMentions },
    };
  }

  queueBroadcast(): void {
    if (this.broadcastQueued) return;
    this.broadcastQueued = true;
    queueMicrotask(() => {
      this.broadcastQueued = false;
      if (this.win.isDestroyed()) return;
      this.win.webContents.send(CHROME_CHANNELS.state, this.state());
      const active = this.active();
      this.win.setTitle(this.phase === "app" && active ? `${active.title} – Easel` : "Easel");
    });
  }
}
