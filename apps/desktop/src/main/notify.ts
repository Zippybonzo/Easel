import { join } from "node:path";
import type { DesktopNotification } from "@easel/desktop-bridge";
import { type BrowserWindow, Notification, app, nativeImage } from "electron";
import { NotificationGate } from "./badge";
import { safePath } from "./urls";

export const resource = (name: string) =>
  app.isPackaged
    ? join(process.resourcesPath, "resources", name)
    : join(__dirname, "../../resources", name);

/**
 * Native notifications for Easel Chat, and the unread badge on the dock or taskbar.
 *
 * The page decides what deserves one (mentions, DMs and groups, not muted, not on do not
 * disturb: src/ui/chat/store.tsx). Desktop decides whether to show it: never while the window
 * has focus, since the page on screen already toasts it, and only once however many tabs ask.
 */
export class Notifier {
  private gate = new NotificationGate();
  private live = new Map<string, Notification>();
  private badgeIcon: Electron.NativeImage | null = null;

  constructor(
    private window: () => BrowserWindow,
    private open: (path: string, accountId?: string) => void,
  ) {}

  show(input: DesktopNotification, accountId?: string): void {
    if (!Notification.isSupported()) return;
    const win = this.window();
    if (win.isFocused() && win.isVisible() && !win.isMinimized()) return;
    if (!this.gate.admit(input)) return;
    const path = safePath(input.path) ?? "/";

    // One per conversation: the next message replaces the last rather than stacking.
    this.live.get(input.tag)?.close();
    const notification = new Notification({
      title: input.title.slice(0, 120),
      body: input.body.slice(0, 400),
      silent: input.sound === false,
      icon:
        process.platform === "darwin"
          ? undefined
          : nativeImage.createFromPath(resource("icon.png")),
    });
    notification.on("click", () => {
      this.live.delete(input.tag);
      this.open(path, accountId);
    });
    notification.on("close", () => {
      if (this.live.get(input.tag) === notification) this.live.delete(input.tag);
    });
    this.live.set(input.tag, notification);
    notification.show();
    if (process.platform === "win32") win.flashFrame(true);
  }

  setBadge(count: number): void {
    if (process.platform === "win32") {
      const win = this.window();
      if (win.isDestroyed()) return;
      this.badgeIcon ??= nativeImage.createFromPath(resource("badge.png"));
      win.setOverlayIcon(count > 0 ? this.badgeIcon : null, count > 0 ? `${count} unread` : "");
      return;
    }
    app.setBadgeCount(count);
  }
}
