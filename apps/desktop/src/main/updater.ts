import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserWindow, type MessageBoxOptions, app, dialog, shell } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateState } from "../shared/ipc";
import {
  RELEASES_URL,
  UPDATE_CHECK_EVERY_MS,
  UPDATE_FIRST_CHECK_MS,
  type UpdateMode,
  unsignedMacFrom,
  updateMode,
} from "./update-mode";

/**
 * Automatic updates from the latest GitHub release (electron-builder's generic provider, see
 * electron-builder.yml). Checks shortly after launch, every few hours, and on "Check for
 * Updates…". Errors are logged; only a check the person asked for says anything about them.
 */

type Hooks = {
  /** The window dialogs are shown over, if there is one. */
  parent: () => BrowserWindow | null;
  /** The state changed; the chrome should be sent it again. */
  changed: () => void;
};

let hooks: Hooks | null = null;
let mode: UpdateMode = "off";
let state: UpdateState = { kind: "idle" };
/** A "Check for Updates…" is waiting for its answer, so the result gets a dialog. */
let asked = false;

export function currentUpdate(): UpdateState {
  return state;
}

function setState(next: UpdateState) {
  state = next;
  hooks?.changed();
}

function readUnsignedMac(): boolean {
  try {
    return unsignedMacFrom(
      JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")),
    );
  } catch {
    return false;
  }
}

export function startUpdates(next: Hooks): void {
  hooks = next;
  mode = updateMode({
    isPackaged: app.isPackaged,
    platform: process.platform,
    unsignedMac: readUnsignedMac(),
    env: process.env,
  });
  if (mode === "off") return;

  autoUpdater.logger = console;
  autoUpdater.autoDownload = mode === "install";
  autoUpdater.autoInstallOnAppQuit = mode === "install";

  autoUpdater.on("update-available", (info) => {
    const version = info.version;
    if (mode === "notify") {
      setState({ kind: "available", version });
      if (asked) {
        asked = false;
        void ask({
          type: "info",
          message: `Easel ${version} is available`,
          detail:
            "This build can't install updates itself. Download the new version from the release page.",
          buttons: ["Download", "Later"],
          defaultId: 0,
          cancelId: 1,
        }).then((response) => {
          if (response === 0) void shell.openExternal(RELEASES_URL);
        });
      }
      return;
    }
    // install: electron-updater starts the download itself; tell the person if they asked.
    if (asked) {
      asked = false;
      void ask({
        type: "info",
        message: "Downloading update…",
        detail: `Easel ${version} is downloading. You'll be asked to restart once it's ready.`,
        buttons: ["OK"],
      });
    }
  });

  autoUpdater.on("update-not-available", () => {
    if (!asked) return;
    asked = false;
    void ask({
      type: "info",
      message: "You're up to date",
      detail: `Easel ${app.getVersion()} is the latest version.`,
      buttons: ["OK"],
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    setState({ kind: "ready", version: info.version });
    if (!asked) return;
    asked = false;
    void ask({
      type: "info",
      message: `Easel ${info.version} is ready to install`,
      detail: "Restart Easel to finish updating. Your tabs will be back where you left them.",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    }).then((response) => {
      if (response === 0) installUpdate();
    });
  });

  autoUpdater.on("error", (error) => {
    console.error("[updater]", error?.message ?? error);
    if (!asked) return;
    asked = false;
    void ask({
      type: "warning",
      message: "Couldn't check for updates",
      detail: "Check your connection and try again in a little while.",
      buttons: ["OK"],
    });
  });

  setTimeout(() => void runCheck(), UPDATE_FIRST_CHECK_MS);
  setInterval(() => void runCheck(), UPDATE_CHECK_EVERY_MS);
}

/** "Check for Updates…" from the menus. */
export function checkForUpdates(): void {
  if (mode === "off") {
    void ask({
      type: "info",
      message: "Updates aren't checked in this build",
      detail: app.isPackaged
        ? "Automatic updates are turned off on this computer."
        : "Updates are only checked in the installed app.",
      buttons: ["OK"],
    });
    return;
  }
  if (state.kind === "ready") {
    asked = true;
    void ask({
      type: "info",
      message: `Easel ${state.version} is ready to install`,
      detail: "Restart Easel to finish updating.",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    }).then((response) => {
      asked = false;
      if (response === 0) installUpdate();
    });
    return;
  }
  asked = true;
  void runCheck();
}

/** The title bar's "Restart" (only offered once an update is downloaded). */
export function installUpdate(): void {
  if (state.kind !== "ready") return;
  try {
    autoUpdater.quitAndInstall(false, true);
  } catch (error) {
    console.error("[updater] install failed", error);
  }
}

/** The title bar's "Download" for builds that can't install updates themselves. */
export function downloadUpdate(): void {
  if (mode === "notify") void shell.openExternal(RELEASES_URL);
}

async function runCheck(): Promise<void> {
  if (mode === "off") return;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // Already logged and, when asked, shown by the "error" handler above.
  }
}

function ask(options: MessageBoxOptions): Promise<number> {
  const parent = hooks?.parent() ?? null;
  const shown =
    parent && !parent.isDestroyed()
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options);
  return shown.then((result) => result.response);
}
