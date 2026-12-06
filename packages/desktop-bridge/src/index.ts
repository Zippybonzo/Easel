/**
 * The contract between Easel's web app and Easel Desktop.
 *
 * Desktop loads the real web app (from whichever Easel server you sign in to) in one view per
 * tab, and its preload script puts a `window.easelDesktop` object in each. The web app checks for
 * it and, when it is there, hands the window chrome what it used to draw itself: the sidebar
 * toggle, search, inbox and New page move up into the title bar beside the tabs, and chat
 * notifications become native ones.
 *
 * Everything that crosses the boundary is described here, so either side can change only in
 * step with the other. The web app imports types only (`import type`), so nothing here ships in
 * its bundle; Desktop imports the channel names too.
 */

/** Bumped when a change here needs both sides updated together. */
export const DESKTOP_BRIDGE_VERSION = 1;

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
  | { type: "navigate"; path: string };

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
   * or a drawer), so the title bar can start the tabs right above the page.
   */
  sidebarWidth: number;
  workspaceSlug: string | null;
  workspaceName: string | null;
  /** The theme the page resolved to, so the title bar and window match it. */
  theme: DesktopTheme;
};

export type DesktopTheme = "light" | "dark" | "amoled";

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
  /** Listen for the title bar's commands. Returns the unsubscribe. */
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  reportPage(state: Partial<DesktopPageState>): void;
  reportUnread(unread: DesktopUnread): void;
  /** A native notification. Desktop drops duplicates from other tabs and holds them while you're looking. */
  notify(notification: DesktopNotification): void;
  openTab(path: string, options?: DesktopOpenOptions): void;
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
} as const;
