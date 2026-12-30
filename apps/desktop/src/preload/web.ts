import {
  DESKTOP_BRIDGE_VERSION,
  type DesktopCommand,
  type DesktopPlatform,
  type DesktopRole,
  type DesktopSettingsInfo,
  type EaselDesktop,
  type EaselDesktopSettings,
  WEB_CHANNELS,
} from "@easel/desktop-bridge";
import { contextBridge, ipcRenderer } from "electron";

/**
 * `window.easelDesktop` for pages in tabs and the sidebar. Only the server you signed in to gets it: a tab that
 * wanders off to another site (an OAuth round trip, say) sees a plain browser.
 */
const arg = (name: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";

const origin = arg("easel-origin");

if (origin && location.origin === origin) {
  const listeners = new Set<(command: DesktopCommand) => void>();
  ipcRenderer.on(WEB_CHANNELS.command, (_event, command: DesktopCommand) => {
    for (const listener of listeners) listener(command);
  });

  const settingsListeners = new Set<(info: DesktopSettingsInfo) => void>();
  ipcRenderer.on(WEB_CHANNELS.settingsChanged, (_event, info: DesktopSettingsInfo) => {
    for (const listener of settingsListeners) listener(info);
  });
  const settings: EaselDesktopSettings = {
    get: () => ipcRenderer.invoke(WEB_CHANNELS.settingsGet),
    set: (patch) => ipcRenderer.invoke(WEB_CHANNELS.settingsSet, patch),
    onChange(listener) {
      settingsListeners.add(listener);
      return () => settingsListeners.delete(listener);
    },
    switchAccount: (id) => ipcRenderer.send(WEB_CHANNELS.accountSwitch, id),
    openAccount: (id, path) => ipcRenderer.send(WEB_CHANNELS.accountOpen, id, path),
    refreshAccounts: () => ipcRenderer.send(WEB_CHANNELS.accountsRefresh),
    addAccount: () => ipcRenderer.send(WEB_CHANNELS.accountAdd),
    signOutAccount: (id) => ipcRenderer.send(WEB_CHANNELS.accountSignOut, id),
    checkForUpdates: () => ipcRenderer.send(WEB_CHANNELS.checkForUpdates),
    switchToPhoenix: () => ipcRenderer.send(WEB_CHANNELS.phoenixSwitch),
  };

  const bridge: EaselDesktop = {
    bridgeVersion: DESKTOP_BRIDGE_VERSION,
    platform: arg("easel-platform") as DesktopPlatform,
    appVersion: arg("easel-version"),
    role: (arg("easel-role") === "sidebar" ? "sidebar" : "tab") as DesktopRole,
    onCommand(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reportPage: (state) => ipcRenderer.send(WEB_CHANNELS.page, state),
    reportUnread: (unread) => ipcRenderer.send(WEB_CHANNELS.unread, unread),
    notify: (notification) => ipcRenderer.send(WEB_CHANNELS.notify, notification),
    openTab: (path, options) => ipcRenderer.send(WEB_CHANNELS.openTab, path, options),
    dispatch: (command) => ipcRenderer.send(WEB_CHANNELS.dispatch, command),
    reportOverlay: (open) => ipcRenderer.send(WEB_CHANNELS.overlay, !!open),
    settings,
  };
  contextBridge.exposeInMainWorld("easelDesktop", bridge);
}
