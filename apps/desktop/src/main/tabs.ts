import { join } from "node:path";
import {
  type DesktopCommand,
  type DesktopPageState,
  type DesktopRole,
  type DesktopShell,
  type DesktopTabIcon,
  WEB_CHANNELS,
} from "@easel/desktop-bridge";
import { type WebContents, WebContentsView, app, dialog, shell } from "electron";
import type { ChromeTab, Theme } from "../shared/ipc";
import { GOOGLE_CONNECT_PATH, connectGoogleInBrowser } from "./auth";
import { pageContextMenu } from "./context-menu";
import { configureSession, dropSnapshot, saveSnapshot, snapshotUrl } from "./session";
import { isExternalUrl, isLoginPath, pathOnServer, tabTitle } from "./urls";

export const THEME_BACKGROUND: Record<Theme, string> = {
  light: "#ffffff",
  dark: "#191919",
  amoled: "#000000",
};

/** How long a page may take to say it's ready before it is shown anyway. */
const READY_FALLBACK_MS = 900;

let nextId = 0;
export const newTabId = () => `t${Date.now().toString(36)}${(nextId++).toString(36)}`;

export type TabHost = {
  origin(): string;
  /** The session this tab's account signs in with (see session.ts). */
  partition(): string;
  theme(): Theme;
  changed(tab: Tab): void;
  pageState(tab: Tab, state: Partial<DesktopPageState>): void;
  openTab(path: string, options: { background?: boolean; after?: Tab }): void;
  /** Shows a path in the tab on screen (the sidebar's links). */
  navigateActive(path: string): void;
  sessionMaybeEnded(tab: Tab): void;
};

/**
 * One tab: a page from the Easel server in a WebContentsView of its own. A restored tab starts
 * without a view (no process, no memory) and gets one the first time it's shown, drawing the
 * picture saved last time until the live page is ready.
 *
 * The window's shared sidebar is one of these too (role "sidebar"), never in the tab strip: its
 * view is see-through, so it can stretch over the window for a menu, and it never navigates
 * itself; whatever it opens goes to the tab on screen.
 */
export class Tab {
  view: WebContentsView | null = null;
  title: string;
  icon: DesktopTabIcon | null;
  loading = false;
  ready = false;
  failed: ChromeTab["failed"] = null;
  snapshot: string | null;
  sidebarCollapsed = false;
  /** Where the sidebar ends, in CSS pixels; the chrome scales it by the zoom. */
  sidebarWidth = 0;
  workspaceSlug: string | null = null;
  canGoBack = false;
  canGoForward = false;
  /** The page has said what it's called; document titles stop overriding it. */
  /** The page reported its own title (it is one of Easel's pages, not a screen). */
  namedByPage = false;
  /** A sidebar: the path it was last told the tab on screen shows. */
  toldPath: string | null = null;
  /** What the page drew (see DesktopShell), once it has said. */
  shell: DesktopShell | null = null;
  /** A sidebar whose workspace menu lists the accounts (see DesktopPageState.accountSwitcher). */
  accountSwitcher = false;
  private readyTimer: NodeJS.Timeout | null = null;

  constructor(
    readonly id: string,
    public path: string,
    private host: TabHost,
    saved?: { title: string; icon: DesktopTabIcon | null },
    readonly role: DesktopRole = "tab",
  ) {
    this.title = saved?.title ?? "Easel";
    this.icon = saved?.icon ?? null;
    this.snapshot = snapshotUrl(id);
  }

  get contents(): WebContents | null {
    return this.view && !this.view.webContents.isDestroyed() ? this.view.webContents : null;
  }

  toChrome(): ChromeTab {
    return {
      id: this.id,
      title: this.title,
      icon: this.icon,
      path: this.path,
      loading: this.loading,
      snapshot: this.snapshot,
      ready: this.ready,
      failed: this.failed,
    };
  }

  /** Creates the view and starts loading, if it hasn't already. */
  wake(): WebContentsView {
    if (this.view) return this.view;
    const origin = this.host.origin();
    const partition = this.host.partition();
    configureSession(partition);
    const view = new WebContentsView({
      webPreferences: {
        partition,
        preload: join(__dirname, "../preload/web.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: true,
        // Cache compiled JavaScript the first time it runs, not after V8 decides it's hot.
        v8CacheOptions: "bypassHeatCheck",
        backgroundThrottling: true,
        additionalArguments: [
          `--easel-origin=${origin}`,
          `--easel-version=${app.getVersion()}`,
          `--easel-platform=${process.platform}`,
          `--easel-role=${this.role}`,
        ],
      },
    });
    view.setBackgroundColor(
      this.role === "sidebar" ? "#00000000" : THEME_BACKGROUND[this.host.theme()],
    );
    view.setVisible(false);
    this.view = view;
    this.wire(view.webContents);
    this.loading = true;
    view.webContents.loadURL(`${origin}${this.path}`).catch(() => {});
    return view;
  }

  /** Goes back to having no view; the tab keeps its place, title and picture. */
  sleep(): void {
    const contents = this.contents;
    this.view = null;
    this.ready = false;
    this.loading = false;
    if (contents) contents.close();
  }

  destroy(): void {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.sleep();
  }

  forgetSnapshot(): void {
    dropSnapshot(this.id);
    this.snapshot = null;
  }

  /** Saves a picture of the page for next launch. Only meaningful while it's on screen. */
  async capture(): Promise<void> {
    const contents = this.contents;
    if (!contents || !this.ready || this.failed) return;
    try {
      const image = await contents.capturePage();
      const url = saveSnapshot(this.id, image);
      if (url) this.snapshot = url;
    } catch {}
  }

  send(command: DesktopCommand): void {
    this.contents?.send(WEB_CHANNELS.command, command);
  }

  /** The page's shell has mounted (or the fallback timer ran out): show it. */
  markReady(): void {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
    if (this.ready) return;
    this.ready = true;
    this.host.changed(this);
  }

  /** The page's half of the bridge is up, so it takes commands (the spare needs this). */
  bridged = false;

  /** Loads a path from scratch: the fallback when a client-side hop didn't happen. */
  load(path: string): void {
    this.path = path;
    this.contents?.loadURL(`${this.host.origin()}${path}`).catch(() => {});
  }

  applyPage(state: Partial<DesktopPageState>): void {
    this.bridged = true;
    if (typeof state.title === "string" && state.title) {
      this.title = state.title;
      this.namedByPage = true;
    }
    if (state.icon !== undefined) this.icon = state.icon;
    if (typeof state.sidebarCollapsed === "boolean") this.sidebarCollapsed = state.sidebarCollapsed;
    if (typeof state.sidebarWidth === "number") this.sidebarWidth = state.sidebarWidth;
    if (state.workspaceSlug !== undefined) this.workspaceSlug = state.workspaceSlug;
    if (state.shell) this.shell = state.shell;
    if (typeof state.accountSwitcher === "boolean") this.accountSwitcher = state.accountSwitcher;
    this.markReady();
    this.host.changed(this);
  }

  private wire(contents: WebContents): void {
    const origin = this.host.origin();
    const sync = () => {
      // By index, as MainWindow.step goes (see there).
      const history = contents.navigationHistory;
      this.canGoBack = history.getActiveIndex() > 0;
      this.canGoForward = history.getActiveIndex() < history.length() - 1;
    };
    const arrived = (url: string) => {
      const path = pathOnServer(url, origin);
      sync();
      if (path === null) {
        this.host.changed(this);
        return;
      }
      if (path !== this.path) {
        // A different screen: its own title and icon come with it.
        this.namedByPage = false;
        this.icon = null;
      }
      this.path = path;
      if (isLoginPath(path)) this.host.sessionMaybeEnded(this);
      this.host.changed(this);
    };

    contents.on("did-start-loading", () => {
      this.loading = true;
      this.host.changed(this);
    });
    contents.on("did-stop-loading", () => {
      this.loading = false;
      this.host.changed(this);
    });
    contents.on("did-navigate", (_e, url) => {
      this.failed = null;
      arrived(url);
    });
    contents.on("did-navigate-in-page", (_e, url, isMainFrame) => {
      if (isMainFrame) arrived(url);
    });
    contents.on("page-title-updated", (_e, title) => {
      // A page names itself through the bridge, live as it's renamed; the document title lags.
      if (this.namedByPage) return;
      this.title = tabTitle(title);
      this.host.changed(this);
    });
    contents.on("did-finish-load", () => {
      // Screens outside the workspace shell (sign-in, onboarding) never report in.
      if (this.ready || this.readyTimer) return;
      this.readyTimer = setTimeout(() => this.markReady(), READY_FALLBACK_MS);
    });
    contents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
      // -3 is an aborted load: a redirect or a navigation that replaced it.
      if (!isMainFrame || code === -3) return;
      const host = (() => {
        try {
          return new URL(url).host;
        } catch {
          return "the server";
        }
      })();
      this.failed = {
        title: code <= -100 && code > -200 ? `Can’t reach ${host}` : "This page didn’t load",
        message:
          code <= -100 && code > -200
            ? "You may be offline, or the server may be down. Try again in a moment."
            : `${description || "Something went wrong"} (${code}).`,
      };
      this.loading = false;
      this.host.changed(this);
    });
    contents.on("render-process-gone", (_e, details) => {
      if (details.reason === "clean-exit") return;
      this.failed = {
        title: "This tab stopped working",
        message: "The page crashed or ran out of memory. Reload to restore it.",
      };
      this.ready = false;
      this.host.changed(this);
    });

    // Gmail's Google sign-in goes to the system browser (passkeys work there), never in here.
    const googleConnect = (url: string): boolean => {
      const path = pathOnServer(url, origin);
      if (path === null || new URL(path, origin).pathname !== GOOGLE_CONNECT_PATH) return false;
      void connectGoogleInBrowser(origin, this.host.partition()).then((result) => {
        if (!result.ok)
          void dialog.showMessageBox({
            type: "error",
            message: "Couldn’t start Google sign-in",
            detail: result.message,
          });
      });
      return true;
    };

    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (googleConnect(url)) return { action: "deny" };
      const path = pathOnServer(url, origin);
      if (path !== null) {
        this.host.openTab(path, { background: disposition === "background-tab", after: this });
      } else if (isExternalUrl(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (googleConnect(url)) {
        event.preventDefault();
        return;
      }
      if (!/^https?:/i.test(url)) {
        event.preventDefault();
        if (/^mailto:|^tel:/i.test(url)) void shell.openExternal(url);
        return;
      }
      if (this.role !== "sidebar") return;
      // The sidebar stays put: a link it follows the ordinary way opens in the tab on screen.
      event.preventDefault();
      const path = pathOnServer(url, origin);
      if (path !== null) this.host.navigateActive(path);
      else void shell.openExternal(url);
    });
    contents.on("context-menu", (_e, params) => {
      pageContextMenu(contents, params, origin, (path) =>
        this.host.openTab(path, { background: true, after: this }),
      );
    });
  }
}
