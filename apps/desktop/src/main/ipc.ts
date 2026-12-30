import {
  type DesktopCommand,
  type DesktopNotification,
  type DesktopPageState,
  type DesktopSettings,
  type DesktopUnread,
  WEB_CHANNELS,
} from "@easel/desktop-bridge";
import { Menu, type WebContents, ipcMain } from "electron";
import { CHROME_CHANNELS } from "../shared/ipc";
import { settings } from "./store";
import type { Tab } from "./tabs";
import {
  closeUpdateCard,
  isUpdateCardSender,
  resizeUpdateCard,
  toggleUpdateCard,
} from "./update-card";
import {
  checkForUpdates,
  dismissJustUpdated,
  downloadUpdate,
  installUpdate,
  openRelease,
} from "./updater";
import type { MainWindow } from "./window";

const COMMANDS = new Set<DesktopCommand["type"]>([
  "toggle-sidebar",
  "quick-find",
  "new-page",
  "inbox",
  "settings",
  "shortcuts",
  "navigate",
]);

const THEMES = new Set(["light", "dark", "amoled"]);
const SHELLS = new Set(["sidebar", "tab", "full"]);
const EVENT_NAME = /^easel:[a-z0-9:-]{1,64}$/;
const count = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(0, n | 0) : 0;
const text = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : "");

/**
 * Every message is checked for where it came from: the chrome's channels only answer the
 * window's own page, and the bridge's only answer tabs showing the signed-in server.
 */
export function registerIpc(main: () => MainWindow | null, actions: { signOut: () => void }) {
  const chrome =
    (handler: (w: MainWindow, ...args: any[]) => unknown) =>
    (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent, ...args: any[]) => {
      const w = main();
      if (!w || event.sender !== w.win.webContents) return undefined;
      return handler(w, ...args);
    };
  const handle = (channel: string, fn: (w: MainWindow, ...args: any[]) => unknown) =>
    ipcMain.handle(channel, chrome(fn));
  const on = (channel: string, fn: (w: MainWindow, ...args: any[]) => unknown) =>
    ipcMain.on(channel, chrome(fn));
  // The update card is a window of its own, but it's the chrome's page too: these few channels
  // answer it as well as the title bar.
  const onChromeOrCard = (channel: string, fn: (w: MainWindow, ...args: any[]) => unknown) =>
    ipcMain.on(channel, (event, ...args) => {
      const w = main();
      if (!w || (event.sender !== w.win.webContents && !isUpdateCardSender(event.sender))) return;
      return fn(w, ...args);
    });

  // The card asks for the state when it opens, so the state call answers it as well.
  ipcMain.handle(CHROME_CHANNELS.getState, (event) => {
    const w = main();
    if (!w || (event.sender !== w.win.webContents && !isUpdateCardSender(event.sender)))
      return undefined;
    return w.state();
  });
  handle(CHROME_CHANNELS.checkServer, (w, url) => w.checkServer(text(url, 2048)));
  handle(CHROME_CHANNELS.password, (w, login, password) =>
    w.passwordSignIn(text(login, 64), text(password, 512)),
  );
  handle(CHROME_CHANNELS.discord, (w) => w.windowSignIn("/auth/discord?redirect=/"));
  handle(CHROME_CHANNELS.join, (w, path) => {
    const invite = text(path, 256);
    if (!/^\/join\/[A-Za-z0-9_-]+$/.test(invite))
      return { ok: false, error: { title: "That invite link isn’t valid", message: "" } };
    return w.windowSignIn(invite);
  });
  handle(CHROME_CHANNELS.forgetServer, (w, url) => w.forgetServer(text(url, 2048)));
  handle(CHROME_CHANNELS.clearServer, (w) => w.clearServer());
  on(CHROME_CHANNELS.switchAccount, (w, id) => w.switchAccount(text(id, 64)));
  on(CHROME_CHANNELS.addAccount, (w) => w.addAccount());
  on(CHROME_CHANNELS.cancelAddAccount, (w) => w.cancelAddAccount());
  on(CHROME_CHANNELS.accountMenu, (w, x, y) => {
    const accounts = w.accountChoices();
    Menu.buildFromTemplate([
      ...accounts.map((a) => ({
        label: a.expired ? `${a.label} — sign in again` : a.label,
        type: "radio" as const,
        checked: a.current,
        click: () => w.switchAccount(a.id),
      })),
      { type: "separator" },
      { label: "Add Account…", click: () => w.addAccount() },
      ...(accounts.some((a) => a.current)
        ? [
            {
              label: "Sign Out of This Account",
              click: () => actions.signOut(),
            },
          ]
        : []),
    ]).popup({ window: w.win, x: Math.round(count(x)), y: Math.round(count(y)) });
  });

  onChromeOrCard(CHROME_CHANNELS.installUpdate, () => installUpdate());
  onChromeOrCard(CHROME_CHANNELS.downloadUpdate, () => downloadUpdate());
  onChromeOrCard(CHROME_CHANNELS.openRelease, (_w, version) => openRelease(text(version, 32)));
  onChromeOrCard(CHROME_CHANNELS.closeUpdateCard, () => closeUpdateCard());
  onChromeOrCard(CHROME_CHANNELS.resizeUpdateCard, (_w, height) => resizeUpdateCard(count(height)));
  on(CHROME_CHANNELS.dismissJustUpdated, () => dismissJustUpdated());
  on(CHROME_CHANNELS.openUpdateCard, (w, raw) => {
    const box = (raw ?? {}) as Record<string, unknown>;
    const edge = (key: string) =>
      typeof box[key] === "number" && Number.isFinite(box[key]) ? (box[key] as number) : 0;
    const pill = { left: edge("left"), right: edge("right"), bottom: edge("bottom") };
    toggleUpdateCard(w.win, pill, w.state().theme);
  });
  on(CHROME_CHANNELS.newTab, (w) => w.newTab());
  on(CHROME_CHANNELS.closeTab, (w, id) => w.closeTab(text(id, 64)));
  on(CHROME_CHANNELS.activateTab, (w, id) => w.activate(text(id, 64)));
  on(CHROME_CHANNELS.moveTab, (w, id, index) => w.moveTab(text(id, 64), count(index)));
  on(CHROME_CHANNELS.retryTab, (w, id) => w.retryTab(text(id, 64)));
  on(CHROME_CHANNELS.back, (w) => w.back());
  on(CHROME_CHANNELS.forward, (w) => w.forward());
  on(CHROME_CHANNELS.command, (w, command: DesktopCommand) => {
    if (command && COMMANDS.has(command.type)) w.command(command);
  });
  on(CHROME_CHANNELS.tabMenu, (w, id) => {
    const tabId = text(id, 64);
    Menu.buildFromTemplate([
      { label: "New Tab", click: () => w.newTab() },
      { label: "Duplicate", click: () => w.duplicateTab(tabId) },
      { label: "Reload", click: () => w.retryTab(tabId) },
      { type: "separator" },
      { label: "Close Tab", click: () => w.closeTab(tabId) },
      {
        label: "Close Tabs to the Left",
        enabled: w.tabsBeside(tabId, "left") > 0,
        click: () => w.closeTabsBeside(tabId, "left"),
      },
      {
        label: "Close Tabs to the Right",
        enabled: w.tabsBeside(tabId, "right") > 0,
        click: () => w.closeTabsBeside(tabId, "right"),
      },
      {
        label: "Close Other Tabs",
        enabled: w.tabsBeside(tabId, "left") + w.tabsBeside(tabId, "right") > 0,
        click: () => w.closeOtherTabs(tabId),
      },
      { type: "separator" },
      { label: "Reopen Closed Tab", click: () => w.reopenClosedTab() },
    ]).popup({ window: w.win });
  });
  on(CHROME_CHANNELS.appMenu, (w, x, y) => {
    const server = w.currentServer();
    const info = w.settingsInfo();
    const accounts = w.accountChoices();
    Menu.buildFromTemplate([
      ...(server ? [{ label: `Signed in to ${server.host}`, enabled: false }] : []),
      ...(accounts.length > 1
        ? [
            { type: "separator" as const },
            ...accounts.map((a) => ({
              label: a.label,
              type: "radio" as const,
              checked: a.current,
              click: () => w.switchAccount(a.id),
            })),
          ]
        : []),
      { type: "separator" },
      { label: "Add Account…", click: () => w.addAccount() },
      { label: "Settings", click: () => w.command({ type: "settings" }) },
      { label: "Keyboard shortcuts", click: () => w.command({ type: "shortcuts" }) },
      { label: "Check for Updates…", click: () => checkForUpdates() },
      {
        label: "Keep running in the background",
        type: "checkbox",
        checked: info.runInBackground,
        click: (item) => w.applySettings({ runInBackground: item.checked }),
      },
      ...(info.spotlightSupported
        ? [
            {
              label: "Show pages in Spotlight",
              type: "checkbox" as const,
              checked: info.spotlight,
              click: (item: Electron.MenuItem) => w.applySettings({ spotlight: item.checked }),
            },
          ]
        : []),
      { type: "separator" },
      { label: "Sign out", click: actions.signOut },
    ]).popup({ window: w.win, x: Math.round(count(x)), y: Math.round(count(y)) });
  });

  // ----- Pages, through the bridge ------------------------------------------------------------

  const fromTab = (sender: WebContents): { w: MainWindow; tab: Tab } | null => {
    const w = main();
    const tab = w?.tabFor(sender);
    if (!w || !tab) return null;
    try {
      if (new URL(sender.getURL()).origin !== w.originOf(tab)) return null;
    } catch {
      return null;
    }
    return { w, tab };
  };

  ipcMain.on(WEB_CHANNELS.page, (event, state: Partial<DesktopPageState>) => {
    const from = fromTab(event.sender);
    if (!from || !state || typeof state !== "object") return;
    const clean: Partial<DesktopPageState> = {};
    if (typeof state.title === "string") clean.title = text(state.title, 200);
    if (state.icon === null) clean.icon = null;
    else if (state.icon?.kind === "emoji")
      clean.icon = { kind: "emoji", value: text(state.icon.value, 16) };
    else if (state.icon?.kind === "image" && typeof state.icon.url === "string") {
      // A page can send a URL that doesn't parse; it gets no picture rather than an exception.
      try {
        clean.icon = {
          kind: "image",
          url: new URL(state.icon.url, from.w.originOf(from.tab)).toString(),
        };
      } catch {
        clean.icon = null;
      }
    }
    if (typeof state.sidebarCollapsed === "boolean")
      clean.sidebarCollapsed = state.sidebarCollapsed;
    if (typeof state.sidebarWidth === "number" && Number.isFinite(state.sidebarWidth))
      clean.sidebarWidth = Math.max(0, Math.min(2000, state.sidebarWidth));
    if (state.workspaceSlug === null || typeof state.workspaceSlug === "string")
      clean.workspaceSlug = state.workspaceSlug && text(state.workspaceSlug, 128);
    if (typeof state.workspaceName === "string")
      clean.workspaceName = text(state.workspaceName, 128);
    if (typeof state.shell === "string" && SHELLS.has(state.shell)) clean.shell = state.shell;
    if (typeof state.accountSwitcher === "boolean") clean.accountSwitcher = state.accountSwitcher;
    from.w.pageState(from.tab, clean);
    if (typeof state.theme === "string" && THEMES.has(state.theme)) from.w.setTheme(state.theme);
  });

  ipcMain.on(WEB_CHANNELS.unread, (event, unread: DesktopUnread) => {
    const from = fromTab(event.sender);
    if (!from || !unread) return;
    from.w.reportUnread(from.tab, {
      inbox: count(unread.inbox),
      chatMentions: count(unread.chatMentions),
      chatUnread: count(unread.chatUnread),
    });
  });

  ipcMain.on(WEB_CHANNELS.notify, (event, n: DesktopNotification) => {
    const from = fromTab(event.sender);
    if (!from || !n) return;
    from.w.notify(from.tab, {
      tag: text(n.tag, 200) || "easel",
      title: text(n.title, 200),
      body: text(n.body, 500),
      path: text(n.path, 2048),
      sound: n.sound !== false,
    });
  });

  ipcMain.on(WEB_CHANNELS.openTab, (event, path: string, options?: { background?: boolean }) => {
    const from = fromTab(event.sender);
    if (!from) return;
    from.w.openTab(text(path, 2048), { background: !!options?.background, after: from.tab });
  });

  ipcMain.on(WEB_CHANNELS.dispatch, (event, command: DesktopCommand) => {
    const from = fromTab(event.sender);
    const clean = from && cleanCommand(command);
    if (clean) from.w.dispatchFrom(from.tab, clean);
  });

  // Desktop's own settings and accounts, for the web app's settings window.
  ipcMain.handle(WEB_CHANNELS.settingsGet, (event) => {
    const from = fromTab(event.sender);
    return from?.w.settingsInfo();
  });
  ipcMain.handle(WEB_CHANNELS.settingsSet, (event, patch: Partial<DesktopSettings>) => {
    const from = fromTab(event.sender);
    if (!from) return undefined;
    const raw = patch && typeof patch === "object" ? patch : {};
    const clean: Partial<DesktopSettings> = {};
    for (const key of [
      "runInBackground",
      "launchAtLogin",
      "spotlight",
      "unreadBadge",
      "notifications",
      "keepAccountsReady",
    ] as const)
      if (typeof raw[key] === "boolean") clean[key] = raw[key];
    if (typeof raw.zoom === "number" && Number.isFinite(raw.zoom)) clean.zoom = raw.zoom;
    return from.w.applySettings(clean);
  });
  ipcMain.on(WEB_CHANNELS.accountSwitch, (event, id: unknown) => {
    const from = fromTab(event.sender);
    if (from) from.w.switchAccount(text(id, 64));
  });
  ipcMain.on(WEB_CHANNELS.accountOpen, (event, id: unknown, path: unknown) => {
    const from = fromTab(event.sender);
    const target = text(path, 2048);
    if (from && target.startsWith("/") && !target.startsWith("//"))
      from.w.openAccount(text(id, 64), target);
  });
  ipcMain.on(WEB_CHANNELS.accountsRefresh, (event) => {
    const from = fromTab(event.sender);
    if (from) from.w.refreshAccounts();
  });
  ipcMain.on(WEB_CHANNELS.accountAdd, (event) => {
    if (fromTab(event.sender)) main()?.addAccount();
  });
  ipcMain.on(WEB_CHANNELS.accountSignOut, (event, id: unknown) => {
    const from = fromTab(event.sender);
    if (from) void from.w.signOutAccount(text(id, 64));
  });
  ipcMain.on(WEB_CHANNELS.checkForUpdates, (event) => {
    if (fromTab(event.sender)) checkForUpdates();
  });

  ipcMain.on(WEB_CHANNELS.phoenixSwitch, (event) => {
    const from = fromTab(event.sender);
    if (from) from.w.switchToPhoenix();
  });

  ipcMain.on(WEB_CHANNELS.overlay, (event, open: unknown) => {
    const from = fromTab(event.sender);
    if (from) from.w.sidebarOverlayChanged(from.tab, open === true);
  });
}

/** A command from a page, rebuilt from the fields its type has; anything else is dropped. */
function cleanCommand(command: DesktopCommand): DesktopCommand | null {
  if (!command || typeof command !== "object") return null;
  switch (command.type) {
    case "toggle-sidebar":
    case "quick-find":
    case "new-page":
    case "inbox":
    case "shortcuts":
      return { type: command.type };
    case "settings":
      return { type: "settings", ...(command.tab ? { tab: text(command.tab, 64) } : {}) };
    case "navigate": {
      const path = text(command.path, 2048);
      if (!path.startsWith("/")) return null;
      const intent =
        command.intent && typeof command.intent === "object" ? command.intent : undefined;
      return { type: "navigate", path, ...(intent ? { intent } : {}) };
    }
    case "event":
      if (typeof command.name !== "string" || !EVENT_NAME.test(command.name)) return null;
      return {
        type: "event",
        name: command.name,
        detail: command.detail,
        ...(command.activeOnly === true ? { activeOnly: true } : {}),
      };
    default:
      return null;
  }
}
