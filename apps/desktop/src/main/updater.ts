import { readFileSync } from "node:fs";
import { join } from "node:path";
import { feedNotesFor } from "@easel/desktop-bridge/releases";
import { net, type BrowserWindow, type MessageBoxOptions, app, dialog, shell } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateState } from "../shared/ipc";
import { settings } from "./store";
import {
  RELEASE_SERVER,
  UPDATE_CHECK_EVERY_MS,
  UPDATE_FIRST_CHECK_MS,
  type UpdateMode,
  downloadPageUrl,
  feedUrl,
  isNewer,
  releaseFeedUrl,
  releasePageUrl,
  releaseServer,
  unsignedMacFrom,
  updateMode,
} from "./update-mode";

/**
 * Automatic updates from Easel's release server (update-mode.ts RELEASE_SERVER), whose Worker
 * serves electron-builder's generic feed out of R2. Checks shortly after launch, every few
 * hours, and on "Check for Updates…". Errors are logged; only a check the person asked for says
 * anything about them.
 *
 * The title bar hears about progress (throttled), the release's notes (from the server's
 * /desktop/release.json, and empty when that fails), and once after an update, that the app
 * has just been updated.
 */

type Hooks = {
  /** The window dialogs are shown over, if there is one. */
  parent: () => BrowserWindow | null;
  /** The state changed; the chrome should be sent it again. */
  changed: () => void;
};

/** Download progress reaches the title bar at most this often (the last value always does). */
const PROGRESS_EVERY_MS = 250;
const NOTES_TIMEOUT_MS = 5000;

let hooks: Hooks | null = null;
let mode: UpdateMode = "off";
let server = RELEASE_SERVER;
let state: UpdateState = { kind: "idle" };
let justUpdated: { version: string } | null = null;
let lastProgressAt = 0;
/** A "Check for Updates…" is waiting for its answer, so the result gets a dialog. */
let asked = false;

export function currentUpdate(): UpdateState {
  return state;
}

export function currentJustUpdated(): { version: string } | null {
  return justUpdated;
}

/** The "Updated to …" note has finished showing; it won't come back until the next update. */
export function dismissJustUpdated(): void {
  if (!justUpdated) return;
  justUpdated = null;
  hooks?.changed();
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

/**
 * The first launch of a newer version than the last one that ran (not a fresh install, and not
 * a downgrade) gets the "Updated to …" note. The version is remembered either way.
 */
function noteThisLaunch(): void {
  const now = app.getVersion();
  const before = settings().get("installedVersion");
  if (before && isNewer(now, before)) justUpdated = { version: now };
  if (before !== now) settings().set("installedVersion", now);
}

export function startUpdates(next: Hooks): void {
  hooks = next;
  noteThisLaunch();
  mode = updateMode({
    isPackaged: app.isPackaged,
    platform: process.platform,
    unsignedMac: readUnsignedMac(),
    env: process.env,
  });
  if (mode === "off") return;

  server = releaseServer(process.env);
  // Set here rather than read from the packaged app-update.yml, so the server is decided in one
  // place. One range per request: the Worker streams single ranges straight out of R2, and
  // electron-updater's differential download falls back to a full one if ranges ever fail.
  autoUpdater.setFeedURL({
    provider: "generic",
    url: feedUrl(server),
    useMultipleRangeRequest: false,
  });
  autoUpdater.logger = console;
  autoUpdater.autoDownload = mode === "install";
  autoUpdater.autoInstallOnAppQuit = mode === "install";

  autoUpdater.on("update-available", (info) => {
    const version = info.version;
    if (mode === "notify") {
      setState({ kind: "available", version, notes: [] });
      void loadNotes(version);
      if (asked) {
        asked = false;
        void ask({
          type: "info",
          message: `Easel ${version} is available`,
          detail:
            "This build can't install updates itself. Download the new version from Easel's download page.",
          buttons: ["Download", "Later"],
          defaultId: 0,
          cancelId: 1,
        }).then((response) => {
          if (response === 0) void shell.openExternal(downloadPageUrl(server));
        });
      }
      return;
    }
    // install: electron-updater starts the download itself; the title bar shows its progress.
    lastProgressAt = 0;
    setState({ kind: "downloading", version, percent: 0, notes: [] });
    void loadNotes(version);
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

  autoUpdater.on("download-progress", (progress) => {
    if (state.kind !== "downloading") return;
    const percent = Math.min(100, Math.max(0, Math.round(progress.percent)));
    if (percent === state.percent) return;
    const now = Date.now();
    if (percent < 100 && now - lastProgressAt < PROGRESS_EVERY_MS) return;
    lastProgressAt = now;
    setState({ ...state, percent });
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
    setState({ kind: "ready", version: info.version, notes: notesFor(info.version) });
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
    // A failed download leaves the title bar with nothing to show; the next check tries again.
    if (state.kind === "downloading") setState({ kind: "idle" });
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

/**
 * The title bar's "Restart" (only offered once an update is downloaded). quitAndInstall quits
 * through the app's normal path: `before-quit` saves the tabs and their pictures (window.ts
 * prepareToQuit) before the installer starts, so nothing needs saving here.
 */
export function installUpdate(): void {
  if (state.kind !== "ready") return;
  try {
    autoUpdater.quitAndInstall(false, true);
  } catch (error) {
    console.error("[updater] install failed", error);
  }
}

/** "Download" for builds that can't install updates themselves: Easel's download page. */
export function downloadUpdate(): void {
  if (mode !== "notify" || state.kind !== "available") return;
  void shell.openExternal(downloadPageUrl(server));
}

/** What's new in a version the title bar was given (validated; anything else is ignored). */
export function openRelease(version: string): void {
  const url = releasePageUrl(server, version);
  if (url) void shell.openExternal(url);
}

/** The notes that belong to `version` if they're already in the state. */
function notesFor(version: string): string[] {
  return state.kind !== "idle" && state.version === version ? state.notes : [];
}

/** Fetches the release's notes; the card just shows none when this fails. */
async function loadNotes(version: string): Promise<void> {
  const notes = await fetchNotes(version);
  if (!notes.length || state.kind === "idle" || state.version !== version) return;
  setState({ ...state, notes });
}

async function fetchNotes(version: string): Promise<string[]> {
  try {
    const response = await net.fetch(releaseFeedUrl(server), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(NOTES_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    return feedNotesFor(await response.json(), version);
  } catch {
    return [];
  }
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
