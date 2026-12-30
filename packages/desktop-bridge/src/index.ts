/**
 * The contract between Easel's web app and Easel Desktop.
 *
 * Desktop loads the real web app (from whichever Easel server you sign in to) in views of its
 * own: one per tab, plus one sidebar per window that every tab shares. Its preload script puts a
 * `window.easelDesktop` object in each. The web app checks for it and, when it is there, hands
 * the window chrome what it used to draw itself: the sidebar toggle, search, inbox and New page
 * move up into the title bar beside the tabs, and chat notifications become native ones.
 *
 * The sidebar view loads `/w/<slug>/desktop-sidebar`, which draws Easel's sidebar alone; tabs
 * draw pages without one. The server tells them apart from the rest of the web by
 * DESKTOP_USER_AGENT_TOKEN in the user agent, so both render the right shell from the first
 * byte. Clicks in the sidebar become commands for the tab on screen, and the window-level events
 * the sidebar listens for (a page renamed, trashed or favourited) are relayed between the views.
 *
 * Everything that crosses the boundary is described here, so either side can change only in
 * step with the other. The web app imports types only (`import type`), so nothing here ships in
 * its bundle; Desktop imports the channel names too.
 */

/** Bumped when a change here needs both sides updated together. */
export const DESKTOP_BRIDGE_VERSION = 3;

/**
 * Desktop adds `EaselBridge/<bridge version>` to its user agent (beside `EaselDesktop/<app
 * version>`). A server that sees version 2 or later renders tabs without a sidebar, since the
 * app draws one of its own.
 */
export const DESKTOP_USER_AGENT_TOKEN = "EaselBridge";

/** The path, under a workspace, of the sidebar on its own (`/w/<slug>/desktop-sidebar`). */
export const DESKTOP_SIDEBAR_SEGMENT = "desktop-sidebar";

/** The bridge version in a user agent, or 0 when it isn't Easel Desktop's. */
export function desktopBridgeVersion(userAgent: string | null | undefined): number {
  const match = /\bEaselBridge\/(\d+)/.exec(userAgent ?? "");
  return match ? Number(match[1]) : 0;
}

/** Which view a page is in: a tab, or the window's sidebar. */
export type DesktopRole = "tab" | "sidebar";

export type DesktopPlatform = "darwin" | "win32" | "linux";

/** What the title bar asks the page to do. */
export type DesktopCommand =
  | { type: "toggle-sidebar" }
  | { type: "quick-find" }
  | { type: "new-page" }
  | { type: "inbox" }
  | { type: "settings"; tab?: string }
  | { type: "shortcuts" }
  /** A path on the Easel server, routed in-app (no reload). */
  | { type: "navigate"; path: string; intent?: DesktopNavIntent }
  /** To the sidebar: the path the tab on screen is showing, so it can highlight it. */
  | { type: "active-path"; path: string }
  /**
   * A window event (`easel:*`) one view dispatched that another needs: a page renamed in a tab
   * reaches the sidebar, a page trashed from the sidebar reaches the tabs.
   */
  | {
      type: "event";
      name: string;
      detail?: unknown;
      /** Only between the sidebar and the tab on screen (a tab behind doesn't send or get it). */
      activeOnly?: boolean;
    };

/**
 * What a sidebar link knows about the page it opens (its title, icon, kind), so the tab can draw
 * it pending while the real page loads. The web app's own shape; Desktop passes it through.
 */
export type DesktopNavIntent = Record<string, unknown>;

/** A tab's icon: the page's emoji, an uploaded image, or nothing (the chrome draws a page). */
export type DesktopTabIcon = { kind: "emoji"; value: string } | { kind: "image"; url: string };

/** What a page tells the chrome about itself; any field left out keeps its last value. */
export type DesktopPageState = {
  title: string;
  icon: DesktopTabIcon | null;
  /** The sidebar is closed, so the title bar's toggle shows "open" instead of "close". */
  sidebarCollapsed: boolean;
  /**
   * Where the docked sidebar ends, in CSS pixels from the page's left edge (0 when it's closed
   * or a drawer), so the title bar can start the tabs right above the page. The sidebar view
   * reports its own width; tabs from a server too old to have one report theirs.
   */
  sidebarWidth: number;
  workspaceSlug: string | null;
  workspaceName: string | null;
  /** The theme the page resolved to, so the title bar and window match it. */
  theme: DesktopTheme;
  /**
   * What the page drew: the sidebar alone (the sidebar view), a page without one (a tab), or the
   * whole web shell with its own sidebar (a server from before the shared sidebar).
   */
  shell: DesktopShell;
  /**
   * The sidebar's workspace menu lists every signed-in account and its workspaces (Notion's
   * way), so the title bar needn't carry an account switcher of its own. Servers from before
   * that never say so, and keep the title bar's.
   */
  accountSwitcher: boolean;
};

export type DesktopShell = "sidebar" | "tab" | "full";

export type DesktopTheme = "light" | "dark" | "amoled";

/**
 * Desktop's own preferences, which the web app's settings window shows in a "Desktop" section
 * (bridge version 3 and later; check `easelDesktop.settings` before drawing it). They live in
 * the app, not on the server, so they follow the computer rather than the account.
 */
export type DesktopSettings = {
  /** Keep running in the tray or dock after the window closes, so chat notifications arrive. */
  runInBackground: boolean;
  /** Start Easel when you sign in to the computer. */
  launchAtLogin: boolean;
  /** Put the workspace's pages in macOS Spotlight. */
  spotlight: boolean;
  /** Show unread counts on the dock or taskbar icon. */
  unreadBadge: boolean;
  /** Native notifications for chat while Easel isn't in front. */
  notifications: boolean;
  /** Keep every signed-in account loaded in the background, so switching is instant. */
  keepAccountsReady: boolean;
  /** Page zoom as a Chromium zoom level, -3 to 4 (0 is 100%). */
  zoom: number;
};

/** What the Desktop settings section needs beyond the values themselves. */
export type DesktopSettingsInfo = DesktopSettings & {
  /** Spotlight needs the macOS addon; hide the switch where it isn't there. */
  spotlightSupported: boolean;
  /** Launch at login works on macOS and Windows. */
  launchAtLoginSupported: boolean;
  accounts: DesktopAccount[];
  activeAccountId: string | null;
  /** Easel Phoenix, when there is one for this computer. Absent in older builds of the app. */
  phoenix?: DesktopPhoenix | null;
};

/** Easel Phoenix (apps/phoenix), the native app, as something to switch to. */
export type DesktopPhoenix = {
  /** The newest release, or null when that isn't known (offline, or a build of your own). */
  version: string | null;
  /** It's on this computer already, so switching needs no download. */
  installed: boolean;
  state:
    | { kind: "ready" }
    | { kind: "downloading"; percent: number }
    /** Easel closes in a moment. */
    | { kind: "starting" }
    | { kind: "failed"; message: string };
};

/** A signed-in account, as the Desktop settings and the workspace menu list them. */
export type DesktopAccount = {
  id: string;
  name: string;
  /**
   * A picture the page can draw as it is: a data: URL when the image lives on the account's own
   * server (its session isn't the page's), else an https: URL.
   */
  avatarUrl: string | null;
  /** The address it signed in with, when the server says. Absent in older builds of the app. */
  email?: string | null;
  /** The server it's on: easel.example.com */
  host: string;
  /** Unread inbox items and chat mentions, for accounts other than the one on screen too. */
  unread: number;
  /** The session ended; signing in again replaces it. */
  expired: boolean;
  /**
   * The workspaces it can open, in the server's order, as of the last time Desktop asked (at
   * launch and whenever the workspace menu opens). Absent in older builds of the app, and until the
   * first answer.
   */
  workspaces?: DesktopAccountWorkspace[];
};

/** One of an account's workspaces, for the workspace menu. */
export type DesktopAccountWorkspace = {
  slug: string;
  name: string;
  /** Its picture, drawable as it is (see DesktopAccount.avatarUrl), or null for its initial. */
  icon: string | null;
};

/** The Desktop settings section's half of the bridge. */
export interface EaselDesktopSettings {
  get(): Promise<DesktopSettingsInfo>;
  /** Changes some settings; answers with all of them as they are now. */
  set(patch: Partial<DesktopSettings>): Promise<DesktopSettingsInfo>;
  /** Called when anything above changes (from here, the app's menu or another account's tab). */
  onChange(listener: (info: DesktopSettingsInfo) => void): () => void;
  /** Flicks to another signed-in account. */
  switchAccount(id: string): void;
  /**
   * Flicks to an account (any, the one on screen included) and shows a path of its server in
   * the tab on screen: a workspace from the workspace menu. Absent in older builds of the app.
   */
  openAccount?(id: string, path: string): void;
  /** Asks for fresh account details (names, workspaces); they arrive through onChange. */
  refreshAccounts?(): void;
  /** Opens the sign-in screen to add another account. */
  addAccount(): void;
  /** Signs one account out and forgets it on this computer. */
  signOutAccount(id: string): void;
  checkForUpdates(): void;
  /**
   * Gets Easel Phoenix if it isn't here yet, and restarts into it with the account on screen.
   * Progress arrives through onChange. Absent in older builds of the app.
   */
  switchToPhoenix?(): void;
}

/** Counts for the dock badge and the inbox button. */
export type DesktopUnread = {
  /** Unread inbox notifications in the workspace on screen. */
  inbox: number;
  /** Mentions, DMs and group messages waiting in Easel Chat. */
  chatMentions: number;
  /** Rooms with anything unread. */
  chatUnread: number;
};

export type DesktopNotification = {
  /** One notification per tag at a time: a busy DM replaces its notification instead of stacking. */
  tag: string;
  title: string;
  body: string;
  /** Where clicking it goes, a path on the Easel server. */
  path: string;
  /** Plays the system sound. Off for quiet updates. */
  sound?: boolean;
};

export type DesktopOpenOptions = {
  /** Open behind the current tab (⌘-click) instead of switching to it. */
  background?: boolean;
};

/** `window.easelDesktop`, present only inside Easel Desktop. */
export interface EaselDesktop {
  readonly bridgeVersion: number;
  readonly platform: DesktopPlatform;
  readonly appVersion: string;
  /** Which view this page is in. */
  readonly role: DesktopRole;
  /** Listen for the title bar's commands. Returns the unsubscribe. */
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  reportPage(state: Partial<DesktopPageState>): void;
  reportUnread(unread: DesktopUnread): void;
  /** A native notification. Desktop drops duplicates from other tabs and holds them while you're looking. */
  notify(notification: DesktopNotification): void;
  openTab(path: string, options?: DesktopOpenOptions): void;
  /**
   * Hands a command to the view it belongs to. From the sidebar, `navigate`, `quick-find`,
   * `settings` and `shortcuts` go to the tab on screen; from a tab, `new-page` and `inbox` go to
   * the sidebar; `toggle-sidebar` is the window's own; `event` crosses to the other side.
   */
  dispatch(command: DesktopCommand): void;
  /**
   * The sidebar has something open that needs more room than the sidebar (a menu, a dialog, the
   * inbox, a resize in progress): Desktop stretches its view over the window, transparent, until
   * it's closed again.
   */
  reportOverlay(open: boolean): void;
  /** Desktop's own preferences and accounts. Absent in apps older than bridge version 3. */
  readonly settings?: EaselDesktopSettings;
}

declare global {
  interface Window {
    easelDesktop?: EaselDesktop;
  }
}

/** IPC channels between a tab's preload and the main process. */
export const WEB_CHANNELS = {
  command: "easel:web:command",
  page: "easel:web:page",
  unread: "easel:web:unread",
  notify: "easel:web:notify",
  openTab: "easel:web:open-tab",
  dispatch: "easel:web:dispatch",
  overlay: "easel:web:overlay",
  settingsGet: "easel:web:settings-get",
  settingsSet: "easel:web:settings-set",
  settingsChanged: "easel:web:settings-changed",
  accountSwitch: "easel:web:account-switch",
  accountOpen: "easel:web:account-open",
  accountsRefresh: "easel:web:accounts-refresh",
  accountAdd: "easel:web:account-add",
  accountSignOut: "easel:web:account-sign-out",
  checkForUpdates: "easel:web:check-for-updates",
  phoenixSwitch: "easel:web:phoenix-switch",
} as const;
