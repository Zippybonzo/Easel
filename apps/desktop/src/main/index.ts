import { BrowserWindow, Menu, app } from "electron";
import { registerIpc } from "./ipc";
import { buildMenu } from "./menu";
import { startPhoenix } from "./phoenix";
import { beforeReady, setupSessions } from "./session";
import { pageFromActivity } from "./spotlight-items";
import { settings } from "./store";
import { createTray } from "./tray";
import { checkForUpdates, startUpdates } from "./updater";
import { MainWindow } from "./window";

// A separate profile (tests, or a second account side by side): EASEL_USER_DATA=/some/dir.
if (process.env.EASEL_USER_DATA) app.setPath("userData", process.env.EASEL_USER_DATA);

beforeReady();

if (process.platform === "win32") app.setAppUserModelId("org.easel.desktop");
if (process.defaultApp && process.argv[1])
  app.setAsDefaultProtocolClient("easel", process.execPath, [process.argv[1]]);
else app.setAsDefaultProtocolClient("easel");

let main: MainWindow | null = null;
let tray: Electron.Tray | null = null;
let rebuildMenu: (() => void) | null = null;
const pendingLinks: string[] = [];

const linkIn = (argv: readonly string[]) =>
  argv.find((arg) => arg.startsWith("easel://") || /^https?:\/\//.test(arg));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const link = linkIn(argv);
    if (link) main?.openExternalLink(link);
    else main?.show();
  });

  // A page chosen in Spotlight (spotlight.ts put it there).
  app.on("continue-activity", (event, type, userInfo) => {
    const pageId = pageFromActivity(type, userInfo);
    if (!pageId) return;
    event.preventDefault();
    const link = `easel://open?path=/${pageId}`;
    if (main) main.openExternalLink(link);
    else pendingLinks.push(link);
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (main) main.openExternalLink(url);
    else pendingLinks.push(url);
  });

  app.whenReady().then(() => {
    setupSessions();
    const signOut = () => void main?.signOut();
    registerIpc(() => main, { signOut });
    rebuildMenu = () => Menu.setApplicationMenu(buildMenu(() => main, signOut, checkForUpdates));
    rebuildMenu();
    openWindow();
    startUpdates({
      parent: () => main?.win ?? null,
      changed: () => main?.queueBroadcast(),
    });
    void startPhoenix({
      changed: () => main?.queueBroadcast(),
      quit: () => app.quit(),
    });
    // Back from Easel Phoenix, which started at login in this app's place.
    if (app.isPackaged && process.platform !== "linux" && process.argv.includes("--open-at-login"))
      app.setLoginItemSettings({ openAtLogin: true });
    if (process.platform !== "darwin")
      tray = createTray({
        open: () => (main ? main.show() : openWindow()),
        newTab: () => {
          if (!main) openWindow();
          main?.show();
          main?.newTab();
        },
        quit: () => app.quit(),
      });
    const link = linkIn(process.argv.slice(1));
    if (link) pendingLinks.push(link);
  });

  app.on("activate", () => {
    if (main) main.show();
    else if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });

  let quitReady = false;
  app.on("before-quit", (event) => {
    if (main) main.quitting = true;
    if (quitReady || !main) return;
    event.preventDefault();
    void main.prepareToQuit().finally(() => {
      quitReady = true;
      app.quit();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !settings().get("runInBackground")) app.quit();
  });
}

function openWindow() {
  const window = new MainWindow();
  main = window;
  window.menuStale = () => rebuildMenu?.();
  window.win.webContents.once("did-finish-load", () => {
    void window.boot().then(() => {
      for (const link of pendingLinks.splice(0)) window.openExternalLink(link);
    });
  });
  // Closing the window keeps Easel running (dock on macOS, tray elsewhere) so notifications
  // still arrive; quitting is ⌘Q or the tray's Quit.
  window.win.on("close", (event) => {
    if (window.quitting) return;
    const keep = process.platform === "darwin" || (settings().get("runInBackground") && tray);
    if (!keep) return;
    event.preventDefault();
    if (window.win.isFullScreen()) {
      window.win.once("leave-full-screen", () => window.win.hide());
      window.win.setFullScreen(false);
    } else window.win.hide();
  });
  window.win.on("closed", () => {
    if (main === window) main = null;
  });
}
