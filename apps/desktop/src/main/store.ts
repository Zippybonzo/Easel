import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DesktopTabIcon } from "@easel/desktop-bridge";
import { app, nativeTheme } from "electron";
import type { ServerInfo, Theme } from "../shared/ipc";

export type SavedTab = {
  id: string;
  /** Path on the server. */
  path: string;
  title: string;
  icon: DesktopTabIcon | null;
};

export type SavedState = {
  server: ServerInfo | null;
  recentServers: ServerInfo[];
  tabs: SavedTab[];
  activeTabId: string | null;
  bounds: { x?: number; y?: number; width: number; height: number; maximized: boolean } | null;
  theme: Theme;
  /** Keep running in the tray/dock after the window closes, so chat notifications still arrive. */
  runInBackground: boolean;
  /** Put the workspace's pages in macOS Spotlight (spotlight.ts). */
  spotlight: boolean;
  zoom: number;
  /** The window's shared sidebar: closed, how wide (CSS pixels), and whose workspace. */
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  sidebarWorkspace: string | null;
  /** The server drew tabs without a sidebar last time, so there's room kept for the shared one. */
  sharedSidebar: boolean;
  /** The version that last ran, to tell an update's first launch apart (updater.ts). */
  installedVersion: string | null;
};

const DEFAULTS: SavedState = {
  server: null,
  recentServers: [],
  tabs: [],
  activeTabId: null,
  bounds: null,
  // Until a page says otherwise, the OS's (see defaultTheme): no white flash on a dark Mac.
  theme: "light",
  runInBackground: true,
  spotlight: true,
  zoom: 0,
  sidebarCollapsed: false,
  sidebarWidth: 240,
  sidebarWorkspace: null,
  sharedSidebar: false,
  installedVersion: null,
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
    } catch {
      this.state = { ...DEFAULTS, theme: defaultTheme() };
    }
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
