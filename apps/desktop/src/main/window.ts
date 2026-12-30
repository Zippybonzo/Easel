import { join } from "node:path";
import {
  DESKTOP_SIDEBAR_SEGMENT,
  type DesktopCommand,
  type DesktopNotification,
  type DesktopPageState,
  type DesktopSettings,
  type DesktopSettingsInfo,
  type DesktopUnread,
  WEB_CHANNELS,
} from "@easel/desktop-bridge";
import { BrowserWindow, type WebContents, app, screen } from "electron";
import {
  CHROME_CHANNELS,
  type ChromeAccount,
  type ChromeState,
  type ChromeUser,
  type Result,
  type ServerInfo,
  TITLEBAR_HEIGHT,
  type Theme,
} from "../shared/ipc";
import { Account, accountUnread, newAccountId } from "./accounts";
import {
  CANCELLED,
  signOut as endSession,
  pictureDataUrl,
  probe,
  signInInWindow,
  signInWithPassword,
} from "./auth";
import { Notifier } from "./notify";
import { currentPhoenix, switchToPhoenix } from "./phoenix";
import { partitionFor, pruneSnapshots, warmConnection, wipeSession } from "./session";
import { SpotlightIndex, spotlightSupported } from "./spotlight";
import { pageIdFromPath } from "./spotlight-items";
import { type SavedAccount, settings } from "./store";
import { THEME_BACKGROUND, Tab, type TabHost, newTabId } from "./tabs";
import { sendToUpdateCard } from "./update-card";
import { currentJustUpdated, currentUpdate } from "./updater";
import {
  moveId,
  neighbourAfterClose,
  parseDeepLink,
  parseServerInput,
  safePath,
  workspaceOfPath,
} from "./urls";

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
/** A sign-in in progress: its own session, so abandoning it leaves nothing behind. */
type Pending = {
  id: string;
  partition: string;
  server: ServerInfo | null;
  /** An expired account this sign-in replaces. */
  replaces: string | null;
};

/** How long after launch other accounts start loading in the background, and the gap between them. */
const WARM_DELAY_MS = 1500;
const WARM_GAP_MS = 600;
/** Workspace sidebars kept loaded, hidden, beside the one on screen (per account). */
const MAX_PARKED_SIDEBARS = 2;
/** How long an account's names and workspaces are trusted before the menu asks again. */
const ACCOUNT_FRESH_MS = 30_000;

const sidebarPath = (slug: string) => `/w/${encodeURIComponent(slug)}/${DESKTOP_SIDEBAR_SEGMENT}`;

export class MainWindow {
  readonly win: BrowserWindow;
  private phase: ChromeState["phase"] = "boot";
  /** Every account signed in on this computer; `current` is the one on screen. */
  private accounts: Account[] = [];
  private current: Account | null = null;
  private pending: Pending | null = null;
  /** An empty stand-in while no account is on screen (the sign-in screen), so state reads are total. */
  private readonly none = new Account("", "", { url: "", host: "" }, null);
  private get a(): Account {
    return this.current ?? this.none;
  }
  // The on-screen account's state, under the names the rest of this class has always used.
  private get tabs() {
    return this.a.tabs;
  }
  private set tabs(value: Tab[]) {
    this.a.tabs = value;
  }
  private get activeId() {
    return this.a.activeId;
  }
  private set activeId(value: string | null) {
    this.a.activeId = value;
  }
  private get spare() {
    return this.a.spare;
  }
  private set spare(value: Tab | null) {
    this.a.spare = value;
  }
  private get workspaceSidebar() {
    return this.a.workspaceSidebar;
  }
  private set workspaceSidebar(value: Tab | null) {
    this.a.workspaceSidebar = value;
  }
  private get mailSidebar() {
    return this.a.mailSidebar;
  }
  private set mailSidebar(value: Tab | null) {
    this.a.mailSidebar = value;
  }
  private get sidebarSlug() {
    return this.a.sidebarSlug;
  }
  private set sidebarSlug(value: string | null) {
    this.a.sidebarSlug = value;
  }
  private get overlaid() {
    return this.a.overlaid;
  }
  private get shared() {
    return this.a.shared;
  }
  private set shared(value: boolean) {
    this.a.shared = value;
  }
  private get closed() {
    return this.a.closed;
  }
  private set closed(value: string[]) {
    this.a.closed = value;
  }
  private get unread() {
    return this.a.unread;
  }
  private hydrated = false;
  private currentTheme: Theme = settings().get("theme");
  readonly spotlight = new SpotlightIndex();
  private notifier: Notifier;
  private broadcastQueued = false;
  private endingSession = false;
  private lastSettingsSent = "";
  /** The app menu lists accounts and settings; it asks to be rebuilt when they change. */
  menuStale: (() => void) | null = null;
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
      (path, accountId) => this.openFromNotification(path, accountId),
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

  // ----- Accounts: booting, signing in, switching, signing out ------------------------------

  /** What an account's tabs ask of the window: its own server and session, then the window's. */
  private hostFor(account: Account): TabHost {
    const live = () => account === this.current;
    return {
      origin: () => account.server.url,
      partition: () => account.partition,
      theme: () => this.currentTheme,
      changed: (tab) => (live() ? this.changed(tab) : this.backgroundChanged(account)),
      pageState: (tab, state) => this.pageState(tab, state),
      openTab: (path, options) => this.openTab(path, options, account),
      navigateActive: (path) => {
        if (live()) this.navigateActive(path);
        else
          account.tabs
            .find((t) => t.id === account.activeId)
            ?.send({ type: "navigate", path: safePath(path) ?? "/" });
      },
      sessionMaybeEnded: () => this.sessionMaybeEnded(account),
    };
  }

  /** Builds an account (and its tabs, not yet loaded) from what was saved. */
  private hydrate(saved: SavedAccount): Account {
    const account = new Account(saved.id, saved.partition, saved.server, saved.user);
    account.host = this.hostFor(account);
    account.expired = saved.expired;
    account.shared = settings().get("sharedSidebar");
    account.sidebarSlug = saved.sidebarWorkspace;
    if (!saved.expired) {
      account.tabs = saved.tabs.map((t) => new Tab(t.id, t.path, account.host, t));
      if (!account.tabs.length) account.tabs = [new Tab(newTabId(), "/", account.host)];
      account.activeId = account.tabs.some((t) => t.id === saved.activeTabId)
        ? saved.activeTabId
        : account.tabs[0]!.id;
    }
    return account;
  }

  /**
   * Shows last session's tabs at once (their pictures stand in until each page is ready) and
   * checks the session alongside, rather than making everyone wait on the network first.
   * A server that doesn't answer like Easel right now (a proxy's error page, a restart) is
   * treated as unreachable: the tabs stay, and a server that was Easel never signs anyone out.
   */
  async boot(): Promise<void> {
    this.accounts = settings()
      .get("accounts")
      .map((saved) => this.hydrate(saved));
    this.hydrated = true;
    pruneSnapshots(this.accounts.flatMap((a) => a.tabs.map((t) => t.id)));
    const wanted =
      this.accounts.find((a) => a.id === settings().get("activeAccountId") && !a.expired) ??
      this.accounts.find((a) => !a.expired) ??
      null;
    if (!wanted) {
      const stale = this.accounts[0];
      this.beginSignIn(stale ? { server: stale.server, replaces: stale.id } : undefined);
      return;
    }
    this.current = wanted;
    this.useSpotlight(wanted);
    warmConnection(wanted.server.url, wanted.partition);
    this.setPhase("app");
    this.activate(wanted.activeId ?? wanted.tabs[0]!.id);
    this.accountsChanged();
    const who = await probe(wanted.server.url, wanted.partition);
    if (who.kind === "signed-in") this.learnUser(wanted, who.user);
    else if (who.kind === "signed-out") this.expire(wanted);
    // Unreachable, or not answering like Easel (a proxy or SSO page): keep everything; each tab
    // draws "Can't reach" with a retry until the server's back.
    this.queueBroadcast();
    void this.verifyOthers();
    this.scheduleWarm();
  }

  /** Checks the other accounts' sessions and refreshes their names, one after another. */
  private async verifyOthers(): Promise<void> {
    for (const account of [...this.accounts]) {
      if (account === this.current || account.expired) continue;
      const who = await probe(account.server.url, account.partition);
      if (!this.accounts.includes(account)) continue;
      if (who.kind === "signed-in") this.learnUser(account, who.user);
      else if (who.kind === "signed-out") this.expire(account);
    }
  }

  private learnUser(account: Account, user: ChromeUser): void {
    account.checkedAt = Date.now();
    const same = JSON.stringify(account.user) === JSON.stringify(user);
    account.user = user;
    if (same) return;
    this.saveAccounts();
    this.accountsChanged();
  }

  /** Shows the sign-in screen. With other accounts signed in, it can go back to them. */
  private beginSignIn(opts?: { server?: ServerInfo | null; replaces?: string | null }): void {
    this.discardPending();
    const id = newAccountId();
    this.pending = {
      id,
      partition: partitionFor(id),
      server: opts?.server ?? null,
      replaces: opts?.replaces ?? null,
    };
    this.setPhase("login");
  }

  private discardPending(): void {
    const pending = this.pending;
    this.pending = null;
    if (pending) void wipeSession(pending.partition);
  }

  /** The sign-in screen's "Back": return to the account that was on screen. */
  cancelAddAccount(): void {
    if (!this.current || !this.pending) return;
    this.discardPending();
    this.setPhase("app");
    this.active()?.contents?.focus();
  }

  addAccount(): void {
    this.show();
    this.beginSignIn();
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
    const pending = this.pending;
    if (!pending) return { ok: false, error: { title: "", message: "" } };
    const who = await probe(parsed.origin, pending.partition);
    if (this.pending !== pending) return { ok: false, error: { title: "", message: "" } };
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
    pending.server = server;
    this.rememberServer(server);
    warmConnection(server.url, pending.partition);
    // Already signed in there (a session from before): straight in.
    if (who.kind === "signed-in" && !parsed.invite) this.completeSignIn(pending, who.user);
    else this.queueBroadcast();
    return { ok: true, server, invite: parsed.invite };
  }

  async passwordSignIn(login: string, password: string): Promise<Result> {
    const pending = this.pending;
    if (!pending?.server)
      return { ok: false, error: { title: "Choose a server first", message: "" } };
    const result = await signInWithPassword(pending.server.url, pending.partition, login, password);
    if (result.ok) await this.afterSignIn(pending);
    return result;
  }

  async windowSignIn(path: string): Promise<Result> {
    const pending = this.pending;
    if (!pending?.server)
      return { ok: false, error: { title: "Choose a server first", message: "" } };
    const result = await signInInWindow(this.win, pending.server.url, pending.partition, path);
    if (result.ok) await this.afterSignIn(pending);
    else if (result.error === CANCELLED) return { ok: false, error: { title: "", message: "" } };
    return result;
  }

  private async afterSignIn(pending: Pending) {
    if (!pending.server) return;
    const who = await probe(pending.server.url, pending.partition);
    this.completeSignIn(
      pending,
      who.kind === "signed-in" ? who.user : { name: "", avatarUrl: null },
    );
  }

  /** The sign-in worked: the new session becomes an account and comes to the front. */
  private completeSignIn(pending: Pending, user: ChromeUser) {
    if (this.pending !== pending || !pending.server) return;
    this.pending = null;
    const account = new Account(pending.id, pending.partition, pending.server, user);
    account.host = this.hostFor(account);
    account.shared = settings().get("sharedSidebar");
    account.tabs = [new Tab(newTabId(), "/", account.host)];
    account.activeId = account.tabs[0]!.id;
    const old = pending.replaces ? this.accounts.findIndex((a) => a.id === pending.replaces) : -1;
    if (old >= 0) {
      const gone = this.accounts[old]!;
      this.closeAllTabsOf(gone);
      void wipeSession(gone.partition);
      this.accounts.splice(old, 1, account);
    } else this.accounts.push(account);
    this.saveAccounts();
    this.switchAccount(account.id);
    this.scheduleWarm();
  }

  private rememberServer(server: ServerInfo) {
    settings().set("server", server);
    settings().set(
      "recentServers",
      [
        server,
        ...settings()
          .get("recentServers")
          .filter((s) => s.url !== server.url),
      ].slice(0, 5),
    );
    this.queueBroadcast();
  }

  forgetServer(url: string) {
    settings().set(
      "recentServers",
      settings()
        .get("recentServers")
        .filter((s) => s.url !== url),
    );
    if (this.pending?.server?.url === url) this.pending.server = null;
    this.queueBroadcast();
  }

  /** Back to choosing a server (the sign-in screen's "Use another server"). */
  clearServer() {
    if (this.pending) this.pending.server = null;
    this.queueBroadcast();
  }

  accountIds(): string[] {
    return this.accounts.map((a) => a.id);
  }

  /**
   * Flicks to another account. Its views are already loaded (see warm), so this only changes
   * which ones are visible: no page loads, nothing to wait for.
   */
  switchAccount(id: string): void {
    const next = this.accounts.find((a) => a.id === id);
    if (!next) return;
    this.show();
    if (next.expired) {
      this.beginSignIn({ server: next.server, replaces: next.id });
      return;
    }
    if (this.pending) this.discardPending();
    const previous = this.current;
    if (previous === next && this.phase === "app") return;
    if (previous && previous !== next) {
      void this.active()?.capture();
      this.hideAccount(previous);
      // A spare is a loaded page nobody is using; it's only kept for the account on screen.
      this.dropSpare(previous);
    }
    this.current = next;
    settings().set("activeAccountId", next.id);
    this.endingSession = false;
    if (!next.tabs.length) {
      next.tabs = [new Tab(newTabId(), "/", next.host)];
      next.activeId = next.tabs[0]!.id;
    }
    this.setPhase("app");
    this.activate(
      next.tabs.some((t) => t.id === next.activeId) ? next.activeId! : next.tabs[0]!.id,
    );
    this.useSpotlight(next);
    this.accountsChanged();
    const link = this.pendingLink;
    this.pendingLink = null;
    if (link) this.openExternalLink(link);
  }

  /** The next or previous account (⌘⌥→ and ⌘⌥←); ⌘⌥1…9 are workspaces (see menu.ts). */
  cycleAccount(step: 1 | -1): void {
    if (this.accounts.length < 2) return;
    const index = this.accounts.findIndex((a) => a === this.current);
    for (let i = 1; i <= this.accounts.length; i++) {
      const next =
        this.accounts[(index + step * i + this.accounts.length * 2) % this.accounts.length]!;
      if (!next.expired) {
        this.switchAccount(next.id);
        return;
      }
    }
  }

  private hideAccount(account: Account) {
    for (const tab of account.allTabs()) tab.view?.setVisible(false);
  }

  private dropSpare(account: Account) {
    if (account.spareTimer) clearTimeout(account.spareTimer);
    account.spareTimer = null;
    if (!account.spare) return;
    this.detach(account.spare);
    account.spare.destroy();
    account.spare = null;
  }

  private useSpotlight(account: Account) {
    void this.spotlight.clear().then(() => {
      if (account === this.current)
        this.spotlight.start(account.server.url, account.server.host, account.partition);
    });
  }

  /** The account on screen, signed out. */
  async signOut(): Promise<void> {
    if (this.current) await this.signOutAccount(this.current.id);
  }

  /** Signs one account out: it leaves at once, and its session is ended and wiped after. */
  async signOutAccount(id: string): Promise<void> {
    const account = this.accounts.find((a) => a.id === id);
    if (!account) return;
    const wasCurrent = account === this.current;
    this.closeAllTabsOf(account);
    this.accounts = this.accounts.filter((a) => a !== account);
    pruneSnapshots(this.accounts.flatMap((a) => a.tabs.map((t) => t.id)));
    this.refreshBadge();
    if (wasCurrent) {
      this.current = null;
      const next = this.accounts.find((a) => !a.expired);
      if (next) this.switchAccount(next.id);
      else {
        void this.spotlight.clear();
        settings().set("activeAccountId", null);
        this.beginSignIn();
      }
    }
    this.saveAccounts();
    this.accountsChanged();
    await endSession(account.server.url, account.partition);
  }

  /** A tab landed on /login: if the server agrees we're signed out, that account has ended. */
  private sessionMaybeEnded(account: Account): void {
    if (this.endingSession || account.expired) return;
    this.endingSession = true;
    void probe(account.server.url, account.partition)
      .then((who) => {
        if (who.kind === "signed-out" && this.accounts.includes(account)) this.expire(account);
      })
      .finally(() => {
        this.endingSession = false;
      });
  }

  /** The session ended (signed out elsewhere, password changed): the account stays listed, to sign in again. */
  private expire(account: Account): void {
    if (account.expired) return;
    const wasCurrent = account === this.current;
    this.closeAllTabsOf(account);
    account.expired = true;
    void wipeSession(account.partition);
    this.refreshBadge();
    if (wasCurrent) {
      this.current = null;
      const next = this.accounts.find((a) => !a.expired);
      if (next) this.switchAccount(next.id);
      else {
        void this.spotlight.clear();
        this.beginSignIn({ server: account.server, replaces: account.id });
      }
    }
    this.saveAccounts();
    this.accountsChanged();
  }

  /**
   * Loads the other accounts' pages in the background (hidden, and throttled by Chromium), so a
   * flick to one is instant and their unread counts and notifications stay live.
   */
  private scheduleWarm(): void {
    if (!settings().get("keepAccountsReady")) return;
    let delay = WARM_DELAY_MS;
    for (const account of this.accounts) {
      if (account === this.current || account.expired) continue;
      setTimeout(() => this.warm(account), delay);
      delay += WARM_GAP_MS;
    }
  }

  private warm(account: Account): void {
    if (!this.accounts.includes(account) || account === this.current || account.expired) return;
    if (!settings().get("keepAccountsReady")) return;
    const tab = account.tabs.find((t) => t.id === account.activeId) ?? account.tabs[0];
    if (!tab) return;
    tab.wake();
    this.attach(tab);
    if (
      account.shared &&
      !account.workspaceSidebar &&
      account.sidebarSlug &&
      !/^\/mail/.test(tab.path)
    )
      account.workspaceSidebar = this.makeSidebar(sidebarPath(account.sidebarSlug), account);
    this.layout();
  }

  /** The setting changed: load the other accounts now, or let them go. */
  keepAccountsReady(on: boolean): void {
    settings().set("keepAccountsReady", on);
    if (on) this.scheduleWarm();
    else
      for (const account of this.accounts) {
        if (account === this.current) continue;
        for (const tab of account.allTabs()) {
          this.detach(tab);
          tab.sleep();
        }
        account.workspaceSidebar = null;
        account.mailSidebar = null;
        account.parkedSidebars.clear();
        account.overlaid.clear();
        account.spare = null;
      }
    this.settingsChanged();
  }

  /** Everything the title bar, the app menu and the settings page list about accounts changed. */
  private accountsChanged(): void {
    this.queueBroadcast();
    this.menuStale?.();
  }

  private accountList(): ChromeAccount[] {
    return this.accounts.map((a) => ({
      id: a.id,
      name: a.user?.name || a.server.host,
      avatarUrl: a.expired ? null : this.picture(a, a.user?.avatarUrl ?? null),
      email: a.user?.email ?? null,
      host: a.server.host,
      unread: accountUnread(a),
      expired: a.expired,
      ...(a.user?.workspaces && !a.expired
        ? {
            workspaces: a.user.workspaces.map((w) => ({
              slug: w.slug,
              name: w.name,
              icon: this.picture(
                a,
                w.iconFileId
                  ? `/api/files/${encodeURIComponent(w.iconFileId)}?v=thumb`
                  : w.guildIcon,
              ),
            })),
          }
        : {}),
    }));
  }

  /**
   * A picture for an account, drawable on any page: one on its own server is fetched with its
   * session (once, in the background; the menu shows an initial until then), one elsewhere
   * (Discord's CDN) is passed on as it is.
   */
  private picture(account: Account, src: string | null): string | null {
    if (!src) return null;
    let url: URL;
    try {
      url = new URL(src, account.server.url);
    } catch {
      return null;
    }
    if (url.origin !== account.server.url) return url.protocol === "https:" ? url.toString() : null;
    const key = url.toString();
    const known = account.pictures.get(key);
    if (known !== undefined) return known;
    account.pictures.set(key, null);
    void pictureDataUrl(account.partition, key).then((data) => {
      if (!data || !this.accounts.includes(account)) return;
      account.pictures.set(key, data);
      this.accountsChanged();
    });
    return null;
  }

  /**
   * The workspace menu opened: accounts not asked about lately are asked again (names,
   * pictures, workspaces), in the background; what changes reaches the menu as it arrives.
   */
  refreshAccounts(): void {
    const now = Date.now();
    for (const account of this.accounts) {
      if (account.expired || now - account.checkedAt < ACCOUNT_FRESH_MS) continue;
      account.checkedAt = now;
      void probe(account.server.url, account.partition).then((who) => {
        if (!this.accounts.includes(account) || who.kind !== "signed-in") return;
        this.learnUser(account, who.user);
      });
    }
  }

  /**
   * The workspace menu's choice: that account on screen, showing that path (a workspace). A tab
   * already in that workspace is left where it is; Notion does the same.
   */
  openAccount(id: string, path: string): void {
    const account = this.accounts.find((a) => a.id === id);
    const safe = safePath(path);
    if (!account || !safe) return;
    if (account !== this.current || this.phase !== "app") this.switchAccount(id);
    if (account !== this.current || account.expired) return;
    const tab = this.active();
    if (!tab) return;
    const slug = workspaceOfPath(safe);
    if (slug && slug === tab.workspaceSlug) {
      tab.contents?.focus();
      return;
    }
    // A page that's up switches itself (no reload); one still loading starts over there.
    if (tab.bridged) this.navigateActive(safe);
    else tab.load(safe);
  }

  /**
   * The app menu's list: each account, and under it the workspaces it can open. ⌘⌥1…9 count
   * through them in this order, as the workspace menu in the sidebar does.
   */
  workspaceChoices(): {
    id: string;
    label: string;
    current: boolean;
    expired: boolean;
    workspaces: { slug: string; name: string; current: boolean }[];
  }[] {
    const here = this.active()?.workspaceSlug ?? this.sidebarSlug;
    return this.accountChoices().map((a) => {
      const account = this.accounts.find((x) => x.id === a.id);
      const workspaces = a.expired ? [] : (account?.user?.workspaces ?? []);
      return {
        ...a,
        workspaces: workspaces.map((w) => ({
          slug: w.slug,
          name: w.name,
          current: a.current && w.slug === here,
        })),
      };
    });
  }

  /** For the app menu and tray: who's signed in, and who's on screen. */
  accountChoices(): { id: string; label: string; current: boolean; expired: boolean }[] {
    return this.accountList().map((a) => ({
      id: a.id,
      label: `${a.name} — ${a.host}${a.unread ? ` (${a.unread})` : ""}`,
      current: a.id === this.current?.id,
      expired: a.expired,
    }));
  }

  currentServer(): ServerInfo | null {
    return this.pending?.server ?? this.current?.server ?? null;
  }

  private saveAccounts(): void {
    if (!this.hydrated) return;
    settings().set(
      "accounts",
      this.accounts.map((a) => ({
        id: a.id,
        partition: a.partition,
        server: a.server,
        user: a.user,
        expired: a.expired,
        tabs: a.tabs.map((t) => ({ id: t.id, path: t.path, title: t.title, icon: t.icon })),
        activeTabId: a.activeId,
        sidebarWorkspace: a.sidebarSlug,
      })),
    );
    settings().set("activeAccountId", this.current?.id ?? null);
  }

  /** A tab in an account that isn't on screen changed: remember it, and let the switcher know. */
  private backgroundChanged(account: Account): void {
    void account;
    this.persistTabsSoon();
    this.queueBroadcast();
  }

  private refreshBadge(): void {
    const total = this.accounts.reduce((sum, a) => sum + accountUnread(a), 0);
    this.notifier.setBadge(settings().get("unreadBadge") ? total : 0);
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
    return this.a.server.url;
  }

  /** The origin a tab's own account signs in to (a page reporting in may be in the background). */
  originOf(tab: Tab): string {
    return (this.accountOf(tab) ?? this.a).server.url;
  }

  /** Which account a view belongs to. */
  private accountOf(tab: Tab): Account | null {
    return this.accounts.find((a) => a.owns(tab)) ?? null;
  }

  theme(): Theme {
    return this.currentTheme;
  }

  private active(): Tab | null {
    return this.tabs.find((t) => t.id === this.activeId) ?? null;
  }

  openTab(
    path: string,
    options: { background?: boolean; after?: Tab } = {},
    account: Account = this.a,
  ): void {
    const safe = safePath(path) ?? "/";
    if (account !== this.a) {
      // An account that isn't on screen opened a link: the tab waits there, unloaded.
      const tab = new Tab(newTabId(), safe, account.host);
      const at = options.after ? account.tabs.indexOf(options.after) : -1;
      account.tabs.splice(at === -1 ? account.tabs.length : at + 1, 0, tab);
      this.saveAccounts();
      this.queueBroadcast();
      return;
    }
    const tab = this.takeSpare(safe) ?? new Tab(newTabId(), safe, this.a.host);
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
    for (const account of this.accounts)
      for (const tab of account.allTabs()) tab.contents?.setZoomLevel(level);
    this.layout();
    this.queueBroadcast();
    this.settingsChanged();
  }

  setZoomLevel(level: number): void {
    this.zoomTo(Math.max(-3, Math.min(4, Math.round(level))));
  }

  private zoomTo(level: number): void {
    settings().set("zoom", level);
    for (const account of this.accounts)
      for (const tab of account.allTabs()) tab.contents?.setZoomLevel(level);
    this.layout();
    this.queueBroadcast();
    this.settingsChanged();
  }

  /** Finds the tab for a webContents (a page reporting in through the bridge). */
  tabFor(contents: WebContents): Tab | null {
    for (const account of this.accounts)
      for (const tab of account.allTabs()) if (tab.contents === contents) return tab;
    return null;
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

  private closeAllTabsOf(account: Account) {
    for (const tab of account.allTabs()) {
      this.detach(tab);
      tab.destroy();
    }
    if (account.spareTimer) clearTimeout(account.spareTimer);
    account.spareTimer = null;
    account.tabs = [];
    account.activeId = null;
    account.spare = null;
    account.workspaceSidebar = null;
    account.mailSidebar = null;
    account.parkedSidebars.clear();
    account.overlaid.clear();
  }

  /**
   * Lays the views out under the title bar. Only the active tab is visible, and only once it's
   * ready (or has failed, when the chrome draws the offline screen instead).
   */
  private layout() {
    const [width, height] = this.win.getContentSize();
    const below = Math.max(0, height - TITLEBAR_HEIGHT);
    for (const account of this.accounts) this.layoutAccount(account, width, below);
    if (this.current && !this.accounts.includes(this.current))
      this.layoutAccount(this.current, width, below);
  }

  /**
   * One account's views. Only the account on screen shows anything; the others keep their views
   * at the same size, hidden, so a flick to them doesn't reflow the page.
   */
  private layoutAccount(account: Account, width: number, below: number) {
    const onScreen = account === this.current;
    const side = this.sidebarSpace(width, account, !onScreen);
    const bounds = { x: side, y: TITLEBAR_HEIGHT, width: Math.max(0, width - side), height: below };
    const shown = this.sidebarOf(account);
    const overlay = !!shown && account.overlaid.has(shown);
    for (const sidebar of account.sidebars()) {
      if (!sidebar.view) continue;
      const show =
        onScreen &&
        sidebar === shown &&
        this.phase === "app" &&
        side > 0 &&
        this.sidebarLiveOf(account);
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
    for (const tab of account.tabs) {
      if (!tab.view) continue;
      tab.view.setBounds(bounds);
      const show =
        onScreen && this.phase === "app" && tab.id === account.activeId && tab.ready && !tab.failed;
      tab.view.setVisible(show);
    }
    account.spare?.view?.setBounds(bounds);
  }

  // ----- The shared sidebar -----------------------------------------------------------------

  /** Which sidebar goes with an account's tab on screen: Mail's in Mail, else the workspace's. */
  private sidebarKind(account: Account = this.a): "workspace" | "mail" {
    const tab = account.tabs.find((t) => t.id === account.activeId);
    return /^\/mail(?:[/?#]|$)/.test(tab?.path ?? "") ? "mail" : "workspace";
  }

  private sidebarOf(account: Account): Tab | null {
    return this.sidebarKind(account) === "mail" ? account.mailSidebar : account.workspaceSidebar;
  }

  /** The sidebar beside the tab on screen. */
  private get sidebar(): Tab | null {
    return this.sidebarOf(this.a);
  }

  private sidebars(): Tab[] {
    return this.a.sidebars();
  }

  private isSidebar(tab: Tab): boolean {
    return this.a.sidebars().includes(tab);
  }

  /** The sidebar has drawn itself and can be shown. */
  private sidebarLiveOf(account: Account): boolean {
    const sidebar = this.sidebarOf(account);
    return !!sidebar?.ready && sidebar.shell === "sidebar" && !sidebar.failed;
  }

  private sidebarLive(): boolean {
    return this.sidebarLiveOf(this.a);
  }

  /**
   * How much of the window's width the sidebar takes, in window pixels (0 when closed). Never
   * narrower than the title bar's cluster on a Mac, so the sidebar's view, the bar's divider and
   * the tab content all start at the same x. The page's own width is kept as it was dragged.
   */
  private sidebarSpace(windowWidth: number, account: Account = this.a, assumeApp = false): number {
    if (
      !account.shared ||
      (!assumeApp && this.phase !== "app") ||
      settings().get("sidebarCollapsed")
    )
      return 0;
    const sidebar = this.sidebarOf(account);
    const zoom = sidebar?.contents?.getZoomFactor() ?? 1;
    // Mail's is a fixed width; the workspace's is dragged, and remembered.
    const css =
      this.sidebarKind(account) === "mail"
        ? sidebar?.sidebarWidth || 248
        : settings().get("sidebarWidth");
    const cluster = clusterMinWidth(this.win.isFullScreen());
    const wanted = Math.max(Math.round(css * zoom), cluster);
    // The page's minimum gives way to the cluster's: in a narrow window the sidebar keeps the
    // bar's buttons inside the divider, and the page takes the rest.
    const cap = Math.max(windowWidth - MIN_PAGE_WIDTH, cluster);
    return Math.max(0, Math.min(wanted, cap));
  }

  private makeSidebar(path: string, account: Account = this.a): Tab {
    const sidebar = new Tab(`sidebar-${newTabId()}`, path, account.host, undefined, "sidebar");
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
      if (!this.workspaceSidebar)
        this.workspaceSidebar = this.parked(slug) ?? this.makeSidebar(sidebarPath(slug));
      else if (slug !== this.sidebarSlug) this.swapSidebar(slug);
      if (slug !== this.sidebarSlug) {
        this.sidebarSlug = slug;
        this.saveAccounts();
        // The app menu ticks the workspace on screen.
        this.menuStale?.();
      }
    }
    this.tellSidebarWhere();
  }

  /**
   * Another workspace's sidebar takes the place of the one showing, which is parked (loaded,
   * hidden) for a quick way back. Switching between a few workspaces then never waits on a page
   * load; past MAX_PARKED_SIDEBARS the longest unused is let go.
   */
  private swapSidebar(slug: string) {
    const account = this.a;
    const leaving = account.workspaceSidebar;
    if (leaving && account.sidebarSlug && leaving.bridged && !leaving.failed) {
      account.overlaid.delete(leaving);
      leaving.view?.setVisible(false);
      account.parkedSidebars.delete(account.sidebarSlug);
      account.parkedSidebars.set(account.sidebarSlug, leaving);
      account.workspaceSidebar = null;
    } else if (leaving) {
      // Never drew (or broke): not worth keeping.
      account.workspaceSidebar = null;
      account.overlaid.delete(leaving);
      this.detach(leaving);
      leaving.destroy();
    }
    account.workspaceSidebar = this.parked(slug) ?? this.makeSidebar(sidebarPath(slug));
    while (account.parkedSidebars.size > MAX_PARKED_SIDEBARS) {
      const [oldest, tab] = account.parkedSidebars.entries().next().value as [string, Tab];
      account.parkedSidebars.delete(oldest);
      this.detach(tab);
      tab.destroy();
    }
  }

  /** A parked sidebar for this workspace, taken out of the parking (to be shown). */
  private parked(slug: string, account: Account = this.a): Tab | null {
    const tab = account.parkedSidebars.get(slug) ?? null;
    if (!tab) return null;
    account.parkedSidebars.delete(slug);
    tab.toldPath = null;
    return tab;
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
    this.a.parkedSidebars.clear();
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
    const account = this.accountOf(tab);
    if (account && account !== this.current) {
      if (open) account.overlaid.add(tab);
      else account.overlaid.delete(tab);
      return;
    }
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
    const account = this.accountOf(from);
    if (account && account !== this.current) {
      // An account in the background still keeps its own sidebar and tabs in step.
      if (command.type !== "event" || command.activeOnly) return;
      const side = account.sidebars().includes(from);
      for (const view of side ? account.tabs : account.sidebars()) view.send(command);
      return;
    }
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
    const account = this.a;
    if (!this.current) return;
    if (account.spareTimer) clearTimeout(account.spareTimer);
    account.spareTimer = setTimeout(() => {
      account.spareTimer = null;
      if (account !== this.current || this.spare || this.phase !== "app" || !this.origin()) return;
      const spare = new Tab(newTabId(), "/", account.host);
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
    const account = this.accountOf(tab);
    if (account && account !== this.current) {
      // An account in the background: keep what it says (its workspace, title, which shell).
      tab.applyPage(state);
      if (!account.sidebars().includes(tab) && tab.shell) account.shared = tab.shell === "tab";
      if (!account.sidebars().includes(tab) && tab.id === account.activeId && state.workspaceSlug)
        account.sidebarSlug ??= state.workspaceSlug;
      this.persistTabsSoon();
      return;
    }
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
    for (const account of this.accounts)
      for (const tab of [...account.tabs, ...(account.spare ? [account.spare] : [])])
        tab.view?.setBackgroundColor(THEME_BACKGROUND[theme]);
    this.queueBroadcast();
  }

  reportUnread(tab: Tab, unread: DesktopUnread): void {
    const account = this.accountOf(tab) ?? this.a;
    account.unread.report(tab.id, tab.workspaceSlug, unread);
    this.refreshBadge();
    this.accountsChanged();
  }

  /** A native notification; a click brings the account it came from to the front. */
  notify(tab: Tab, notification: DesktopNotification): void {
    if (!settings().get("notifications")) return;
    const account = this.accountOf(tab);
    if (!account) return;
    // Accounts are told apart in the gate and in the tray: the same DM tag can exist in both.
    const multiple = this.accounts.length > 1;
    this.notifier.show(
      {
        ...notification,
        tag: `${account.id}:${notification.tag}`,
        title:
          multiple && account.user
            ? `${notification.title} · ${account.server.host}`
            : notification.title,
      },
      account.id,
    );
  }

  /** A notification was clicked: the tab already there, else the active tab goes there. */
  private openFromNotification(path: string, accountId?: string) {
    this.show();
    if (accountId && accountId !== this.current?.id) this.switchAccount(accountId);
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
    // A link on one of the other accounts' servers opens in that account.
    const linked = /^https?:/i.test(link)
      ? this.accounts.find((a) => !a.expired && link.startsWith(a.server.url))
      : undefined;
    if (linked && linked !== this.current && this.phase === "app") this.switchAccount(linked.id);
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
    this.saveAccounts();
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
    this.saveAccounts();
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
      server: this.currentServer(),
      recentServers: settings().get("recentServers"),
      user: this.current?.user ?? null,
      accounts: this.accountList(),
      activeAccountId: this.current?.id ?? null,
      accountsInSidebar: this.shared && this.sidebars().some((s) => s.accountSwitcher),
      adding: !!this.current && !!this.pending,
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
      this.pushSettings();
      const active = this.active();
      this.win.setTitle(this.phase === "app" && active ? `${active.title} – Easel` : "Easel");
    });
  }

  // ----- Desktop's own settings, for the web app's settings window --------------------------

  settingsInfo(): DesktopSettingsInfo {
    const launchAtLoginSupported = app.isPackaged && process.platform !== "linux";
    return {
      runInBackground: settings().get("runInBackground"),
      launchAtLogin: launchAtLoginSupported ? app.getLoginItemSettings().openAtLogin : false,
      spotlight: settings().get("spotlight"),
      unreadBadge: settings().get("unreadBadge"),
      notifications: settings().get("notifications"),
      keepAccountsReady: settings().get("keepAccountsReady"),
      zoom: settings().get("zoom"),
      spotlightSupported: spotlightSupported(),
      launchAtLoginSupported,
      accounts: this.accountList(),
      activeAccountId: this.current?.id ?? null,
      phoenix: currentPhoenix(),
    };
  }

  /** Restarts into Easel Phoenix, as the account on screen and where it is now. */
  switchToPhoenix(): void {
    this.saveAccounts();
    const id = this.current?.id;
    const account =
      settings()
        .get("accounts")
        .find((a) => a.id === id) ?? null;
    void switchToPhoenix(account, this.active()?.path ?? null);
  }

  applySettings(patch: Partial<DesktopSettings>): DesktopSettingsInfo {
    if (typeof patch.runInBackground === "boolean")
      settings().set("runInBackground", patch.runInBackground);
    if (typeof patch.launchAtLogin === "boolean" && app.isPackaged && process.platform !== "linux")
      app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
    if (typeof patch.spotlight === "boolean") this.spotlight.setEnabled(patch.spotlight);
    if (typeof patch.unreadBadge === "boolean") {
      settings().set("unreadBadge", patch.unreadBadge);
      this.refreshBadge();
    }
    if (typeof patch.notifications === "boolean")
      settings().set("notifications", patch.notifications);
    if (typeof patch.keepAccountsReady === "boolean")
      this.keepAccountsReady(patch.keepAccountsReady);
    if (typeof patch.zoom === "number" && Number.isFinite(patch.zoom))
      this.setZoomLevel(patch.zoom);
    this.settingsChanged();
    return this.settingsInfo();
  }

  /** Something the Desktop settings show changed: the menu and every open settings page follow. */
  private settingsChanged(): void {
    this.menuStale?.();
    this.pushSettings();
  }

  private pushSettings(): void {
    const info = this.settingsInfo();
    const sent = JSON.stringify(info);
    if (sent === this.lastSettingsSent) return;
    this.lastSettingsSent = sent;
    // The tabs' settings windows, and the sidebars' workspace menus.
    for (const account of this.accounts)
      for (const tab of [...account.tabs, ...account.sidebars()])
        tab.contents?.send(WEB_CHANNELS.settingsChanged, info);
  }
}
