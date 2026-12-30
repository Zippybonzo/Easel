import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DesktopTabIcon } from "@easel/desktop-bridge";
import { app, nativeTheme } from "electron";
import type { ChromeUser, ServerInfo, Theme } from "../shared/ipc";

export type SavedTab = {
  id: string;
  /** Path on the server. */
  path: string;
  title: string;
  icon: DesktopTabIcon | null;
};

/** The session partition accounts had before there could be several; the first account keeps it. */
export const LEGACY_PARTITION = "persist:easel";

/**
 * One signed-in account: a server and a person, with a session (cookies and storage) of its own
 * so accounts never see each other, and its own tabs, so flicking between them puts everything
 * back where it was.
 */
export type SavedAccount = {
  id: string;
  partition: string;
  server: ServerInfo;
  user: ChromeUser | null;
  /** The session ended while the app was closed or away; signing in again replaces it. */
  expired: boolean;
  tabs: SavedTab[];
  activeTabId: string | null;
  /** The workspace the account's shared sidebar was showing. */
  sidebarWorkspace: string | null;
};

export type SavedState = {
  /** The server chosen on the sign-in screen (before there are accounts: see `accounts`). */
  server: ServerInfo | null;
  recentServers: ServerInfo[];
  accounts: SavedAccount[];
  activeAccountId: string | null;
  /** Before accounts existed: the one session's tabs. Read once, to migrate (see Store). */
  tabs: SavedTab[];
  activeTabId: string | null;
  bounds: { x?: number; y?: number; width: number; height: number; maximized: boolean } | null;
  theme: Theme;
  /** Keep running in the tray/dock after the window closes, so chat notifications still arrive. */
  runInBackground: boolean;
  /** Put the workspace's pages in macOS Spotlight (spotlight.ts). */
  spotlight: boolean;
  /** Unread counts on the dock or taskbar icon. */
  unreadBadge: boolean;
  /** Native notifications for chat. */
  notifications: boolean;
  /** Keep other accounts loaded in the background so switching to them is instant. */
  keepAccountsReady: boolean;
  zoom: number;
  /** The window's shared sidebar: closed, how wide (CSS pixels), and whose workspace. */
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  sidebarWorkspace: string | null;
  /** The server drew tabs without a sidebar last time, so there's room kept for the shared one. */
  sharedSidebar: boolean;
  /** The version that last ran, to tell an update's first launch apart (updater.ts). */
  installedVersion: string | null;
  /** Where Easel Phoenix was put, once someone has switched to it (phoenix.ts). */
  phoenix: { program: string } | null;
};

const DEFAULTS: SavedState = {
  server: null,
  recentServers: [],
  accounts: [],
  activeAccountId: null,
  tabs: [],
  activeTabId: null,
  bounds: null,
  // Until a page says otherwise, the OS's (see defaultTheme): no white flash on a dark Mac.
  theme: "light",
  runInBackground: true,
  spotlight: true,
  unreadBadge: true,
  notifications: true,
  keepAccountsReady: true,
  zoom: 0,
  sidebarCollapsed: false,
  sidebarWidth: 240,
  sidebarWorkspace: null,
  sharedSidebar: false,
  installedVersion: null,
  phoenix: null,
};

/** Before any page has reported its theme: Easel's "System" default, as the OS has it. */
function defaultTheme(): Theme {
  try {
    return nativeTheme.shouldUseDarkColors ? "dark" : "light";
  } catch {
    return "light";
  }
}

/**
 * Desktop's own settings, in one JSON file under userData. Writes are coalesced and land
 * atomically (write a temp file, rename it over), so a crash mid-write can't lose the tabs.
 */
class Store {
  private state: SavedState;
  private timer: NodeJS.Timeout | null = null;
  private readonly file = join(app.getPath("userData"), "desktop-state.json");

  constructor() {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<SavedState>;
      this.state = { ...DEFAULTS, theme: defaultTheme(), ...raw };
      this.migrate(raw);
    } catch {
      this.state = { ...DEFAULTS, theme: defaultTheme() };
    }
  }

  /**
   * From before there could be several accounts: the one session becomes the first account, on
   * the partition it already has, so nobody is signed out by updating.
   */
  private migrate(raw: Partial<SavedState>): void {
    if (raw.accounts || !raw.server || !this.state.tabs) return;
    // Signed in then? With no tabs saved, the app was at the sign-in screen.
    if (!raw.tabs?.length) return;
    this.state.accounts = [
      {
        id: "main",
        partition: LEGACY_PARTITION,
        server: raw.server,
        user: null,
        expired: false,
        tabs: raw.tabs,
        activeTabId: raw.activeTabId ?? null,
        sidebarWorkspace: raw.sidebarWorkspace ?? null,
      },
    ];
    this.state.activeAccountId = "main";
    this.state.tabs = [];
    this.state.activeTabId = null;
  }

  get<K extends keyof SavedState>(key: K): SavedState[K] {
    return this.state[key];
  }

  set<K extends keyof SavedState>(key: K, value: SavedState[K]): void {
    this.state[key] = value;
    this.schedule();
  }

  /** Writes now; for quitting. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(this.state, null, 2));
      renameSync(temp, this.file);
    } catch (error) {
      console.error("Could not save desktop state", error);
    }
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 400);
  }
}

let store: Store | null = null;
export const settings = () => {
  store ??= new Store();
  return store;
};
