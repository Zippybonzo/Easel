import { Menu, Tray, nativeImage } from "electron";
import { resource } from "./notify";

/**
 * On Windows and Linux, closing the window leaves Easel here so chat notifications keep
 * arriving; macOS has the dock for that.
 */
export function createTray(actions: { open: () => void; newTab: () => void; quit: () => void }) {
  const icon = nativeImage.createFromPath(resource("tray.png"));
  const tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("Easel");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Easel", click: actions.open },
      { label: "New Tab", click: actions.newTab },
      { type: "separator" },
      { label: "Quit Easel", click: actions.quit },
    ]),
  );
  tray.on("click", actions.open);
  return tray;
}
