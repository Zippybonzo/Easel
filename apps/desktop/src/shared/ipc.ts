/**
 * What the window's own renderer (the title bar and the sign-in screen, "the chrome") and the
 * main process say to each other. The pages inside tabs talk through `@easel/desktop-bridge`.
 */
import type {
  DesktopAccount,
  DesktopCommand,
  DesktopTabIcon,
  DesktopTheme,
} from "@easel/desktop-bridge";

export type Theme = DesktopTheme;

export type ChromeTab = {
  id: string;
  title: string;
  icon: DesktopTabIcon | null;
  /** Path on the server, for the tooltip. */
  path: string;
  loading: boolean;
  /** A picture of the tab from last time, shown until the live page has painted. */
  snapshot: string | null;
  /** The live page is ready; the chrome stops drawing the snapshot. */
  ready: boolean;
  /** The page didn't load: the chrome draws the offline screen instead. */
  failed: { title: string; message: string } | null;
};

export type ServerInfo = {
  /** Origin, no trailing slash: https://easel.example.com */
  url: string;
  /** Host shown to people: easel.example.com */
  host: string;
};

export type ChromeUser = {
  name: string;
  avatarUrl: string | null;
  email?: string | null;
  /** The workspaces it can open, as /api/me last listed them (for the web's workspace menu). */
  workspaces?: AccountWorkspace[];
};

/** A workspace as /api/me lists it: its picture is a file on that server, or a Discord URL. */
export type AccountWorkspace = {
  slug: string;
  name: string;
  iconFileId: string | null;
  guildIcon: string | null;
};

/** One signed-in account, for the title bar's switcher and the web's workspace menu. */
export type ChromeAccount = DesktopAccount;

export type ChromeState = {
  phase: "boot" | "login" | "app";
  platform: "darwin" | "win32" | "linux" | (string & {});
  appVersion: string;
  fullscreen: boolean;
  /** The window has focus (the title bar dims its tabs when it doesn't, as macOS does). */
  focused: boolean;
  theme: Theme;
  server: ServerInfo | null;
  recentServers: ServerInfo[];
  user: ChromeUser | null;
  /** Every account signed in on this computer, in the order they were added. */
  accounts: ChromeAccount[];
  activeAccountId: string | null;
  /** The page's sidebar lists the accounts itself, so the title bar leaves its switcher out. */
  accountsInSidebar: boolean;
  /** The sign-in screen is adding another account, so it can go back to the one on screen. */
  adding: boolean;
  tabs: ChromeTab[];
  activeTabId: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  sidebarCollapsed: boolean;
  /** Where the sidebar ends, in window pixels (0 when it's hidden). */
  sidebarWidth: number;
  /** One sidebar for the whole window, in a view of its own beside the tab's page. */
  sidebarShared: boolean;
  /** The window's sidebar has drawn itself; until then the chrome draws its place. */
  sidebarReady: boolean;
  unread: { inbox: number; chat: number };
  update: UpdateState;
  /** Just launched a newer version than last time: shown once, then dismissed by the chrome. */
  justUpdated: { version: string } | null;
};

/**
 * What the title bar shows about updates. `available` is an update to fetch from the release
 * page (unsigned macOS builds, which can't install themselves); `downloading` carries the
 * percent so the title bar can draw a ring; `ready` is downloaded and waits for a restart.
 * `notes` are a few plain-text lines from the release, possibly empty.
 */
export type UpdateState =
  | { kind: "idle" }
  | { kind: "available"; version: string; notes: string[] }
  | { kind: "downloading"; version: string; percent: number; notes: string[] }
  | { kind: "ready"; version: string; notes: string[] };

export type SignInError = { title: string; message: string };
export type Result<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: SignInError };

/** The API the chrome preload puts on `window.easelChrome`. */
export interface ChromeApi {
  getState(): Promise<ChromeState>;
  onState(listener: (state: ChromeState) => void): () => void;

  checkServer(url: string): Promise<Result<{ server: ServerInfo; invite: string | null }>>;
  signInWithPassword(login: string, password: string): Promise<Result>;
  signInWithDiscord(): Promise<Result>;
  /** An invite link: opens the join page in the sign-in window. */
  joinWithInvite(path: string): Promise<Result>;
  forgetServer(url: string): Promise<void>;
  clearServer(): Promise<void>;

  /** Flicks to a signed-in account: its tabs, sidebar and place are exactly as it was left. */
  switchAccount(id: string): void;
  /** Shows the sign-in screen to add another account (the one on screen stays signed in). */
  addAccount(): void;
  /** Leaves the sign-in screen for the account that was on screen. */
  cancelAddAccount(): void;
  /** The account switcher's menu, under the title bar's avatar (anchor in CSS pixels). */
  accountMenu(x: number, y: number): void;

  newTab(): void;
  closeTab(id: string): void;
  activateTab(id: string): void;
  moveTab(id: string, toIndex: number): void;
  tabMenu(id: string): void;
  retryTab(id: string): void;

  back(): void;
  forward(): void;
  /** Sends a command to the page in the active tab. */
  command(command: DesktopCommand): void;
  appMenu(x: number, y: number): void;
  /** Restarts into a downloaded update. */
  installUpdate(): void;
  /** Opens Easel's download page, for builds that can't install updates themselves. */
  downloadUpdate(): void;
  /** Opens the update card under the title bar's update pill (anchor in CSS pixels). */
  openUpdateCard(anchor: UpdateCardAnchor): void;
  /** The "Updated to …" note has gone; the main process won't send it again. */
  dismissJustUpdated(): void;
  /** Opens the release notes page for a version. */
  openRelease(version: string): void;
  /** Closes the update card (its own buttons, Escape, or the card's "Later"). */
  closeUpdateCard(): void;
  /** The update card's height, so its window fits its content. */
  resizeUpdateCard(height: number): void;
}

/** Where the update pill is on screen, in CSS pixels of the title bar. */
export type UpdateCardAnchor = { left: number; right: number; bottom: number };

export const CHROME_CHANNELS = {
  getState: "easel:chrome:get-state",
  state: "easel:chrome:state",
  checkServer: "easel:chrome:check-server",
  password: "easel:chrome:password",
  discord: "easel:chrome:discord",
  join: "easel:chrome:join",
  forgetServer: "easel:chrome:forget-server",
  clearServer: "easel:chrome:clear-server",
  switchAccount: "easel:chrome:switch-account",
  addAccount: "easel:chrome:add-account",
  cancelAddAccount: "easel:chrome:cancel-add-account",
  accountMenu: "easel:chrome:account-menu",
  newTab: "easel:chrome:new-tab",
  closeTab: "easel:chrome:close-tab",
  activateTab: "easel:chrome:activate-tab",
  moveTab: "easel:chrome:move-tab",
  tabMenu: "easel:chrome:tab-menu",
  retryTab: "easel:chrome:retry-tab",
  back: "easel:chrome:back",
  forward: "easel:chrome:forward",
  command: "easel:chrome:command",
  appMenu: "easel:chrome:app-menu",
  installUpdate: "easel:chrome:install-update",
  downloadUpdate: "easel:chrome:download-update",
  openUpdateCard: "easel:chrome:open-update-card",
  dismissJustUpdated: "easel:chrome:dismiss-just-updated",
  openRelease: "easel:chrome:open-release",
  closeUpdateCard: "easel:chrome:close-update-card",
  resizeUpdateCard: "easel:chrome:resize-update-card",
} as const;

/** The title bar's height; tabs' pages start below it. */
export const TITLEBAR_HEIGHT = 44;

declare global {
  interface Window {
    easelChrome: ChromeApi;
  }
}
