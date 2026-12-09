import type { DesktopNotification, DesktopUnread } from "@easel/desktop-bridge";

/**
 * Unread counts arrive from every tab; tabs on the same workspace repeat each other, so the
 * newest report per workspace wins and workspaces add up.
 */
export class UnreadLedger {
  private byTab = new Map<string, { workspace: string; unread: DesktopUnread; at: number }>();
  private clock = 0;

  report(tabId: string, workspace: string | null, unread: DesktopUnread): void {
    this.byTab.set(tabId, { workspace: workspace ?? `tab:${tabId}`, unread, at: ++this.clock });
  }

  forget(tabId: string): void {
    this.byTab.delete(tabId);
  }

  /**
   * Newest report for one workspace, or zeros. A tab with no workspace is keyed by its own id
   * (see report), so pass the tab's id for it.
   */
  forWorkspace(workspace: string | null, tabId?: string): DesktopUnread {
    const key = workspace ?? (tabId !== undefined ? `tab:${tabId}` : null);
    let best: { unread: DesktopUnread; at: number } | null = null;
    for (const entry of this.byTab.values())
      if (entry.workspace === key && (!best || entry.at > best.at)) best = entry;
    return best?.unread ?? { inbox: 0, chatMentions: 0, chatUnread: 0 };
  }

  /** The dock badge: inbox plus chat mentions, across workspaces. */
  badge(): number {
    const latest = new Map<string, { unread: DesktopUnread; at: number }>();
    for (const entry of this.byTab.values()) {
      const seen = latest.get(entry.workspace);
      if (!seen || entry.at > seen.at) latest.set(entry.workspace, entry);
    }
    let total = 0;
    for (const { unread } of latest.values()) total += unread.inbox + unread.chatMentions;
    return total;
  }
}

/**
 * Every tab runs Easel Chat's unread stream, so one message can arrive as several identical
 * notification requests. The first one through wins; repeats inside the window are dropped.
 */
export class NotificationGate {
  private seen = new Map<string, number>();

  constructor(private windowMs = 4000) {}

  admit(notification: DesktopNotification, now = Date.now()): boolean {
    for (const [key, at] of this.seen) if (now - at > this.windowMs) this.seen.delete(key);
    const key = `${notification.tag}\u0000${notification.title}\u0000${notification.body}`;
    if (this.seen.has(key)) return false;
    this.seen.set(key, now);
    return true;
  }
}
