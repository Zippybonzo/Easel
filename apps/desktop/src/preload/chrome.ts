import { contextBridge, ipcRenderer } from "electron";
import { CHROME_CHANNELS, type ChromeApi, type ChromeState } from "../shared/ipc";

const send =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.send(channel, ...args);
const invoke =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args);

const api: ChromeApi = {
  getState: () => ipcRenderer.invoke(CHROME_CHANNELS.getState),
  onState(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: ChromeState) => listener(state);
    ipcRenderer.on(CHROME_CHANNELS.state, handler);
    return () => ipcRenderer.removeListener(CHROME_CHANNELS.state, handler);
  },
  checkServer: invoke(CHROME_CHANNELS.checkServer) as ChromeApi["checkServer"],
  signInWithPassword: invoke(CHROME_CHANNELS.password) as ChromeApi["signInWithPassword"],
  signInWithDiscord: invoke(CHROME_CHANNELS.discord) as ChromeApi["signInWithDiscord"],
  joinWithInvite: invoke(CHROME_CHANNELS.join) as ChromeApi["joinWithInvite"],
  forgetServer: invoke(CHROME_CHANNELS.forgetServer) as ChromeApi["forgetServer"],
  clearServer: invoke(CHROME_CHANNELS.clearServer) as ChromeApi["clearServer"],
  switchAccount: send(CHROME_CHANNELS.switchAccount),
  addAccount: send(CHROME_CHANNELS.addAccount),
  cancelAddAccount: send(CHROME_CHANNELS.cancelAddAccount),
  accountMenu: send(CHROME_CHANNELS.accountMenu),
  newTab: send(CHROME_CHANNELS.newTab),
  closeTab: send(CHROME_CHANNELS.closeTab),
  activateTab: send(CHROME_CHANNELS.activateTab),
  moveTab: send(CHROME_CHANNELS.moveTab),
  tabMenu: send(CHROME_CHANNELS.tabMenu),
  retryTab: send(CHROME_CHANNELS.retryTab),
  back: send(CHROME_CHANNELS.back),
  forward: send(CHROME_CHANNELS.forward),
  command: send(CHROME_CHANNELS.command),
  appMenu: send(CHROME_CHANNELS.appMenu),
  installUpdate: send(CHROME_CHANNELS.installUpdate),
  downloadUpdate: send(CHROME_CHANNELS.downloadUpdate),
  openUpdateCard: send(CHROME_CHANNELS.openUpdateCard),
  dismissJustUpdated: send(CHROME_CHANNELS.dismissJustUpdated),
  openRelease: send(CHROME_CHANNELS.openRelease),
  closeUpdateCard: send(CHROME_CHANNELS.closeUpdateCard),
  resizeUpdateCard: send(CHROME_CHANNELS.resizeUpdateCard),
};

contextBridge.exposeInMainWorld("easelChrome", api);

// The theme before the first paint (the state that carries it arrives a moment later).
const theme = process.argv.find((a) => a.startsWith("--easel-theme="))?.slice(14);
if (theme === "light" || theme === "dark" || theme === "amoled") {
  const apply = () => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
  };
  if (document.documentElement) apply();
  else document.addEventListener("readystatechange", apply, { once: true });
}
