import type { ChromeUser, ServerInfo } from "../shared/ipc";
import { UnreadLedger } from "./badge";
import type { Tab, TabHost } from "./tabs";

/**
 * One signed-in account while the app runs: its server, its session, and everything the window
 * keeps for it: tabs, the spare, the shared sidebars. Flicking between accounts swaps which one
 * the window shows; the others keep their views loaded (hidden), so coming back is instant.
 */
export class Account {
  tabs: Tab[] = [];
  activeId: string | null = null;
  spare: Tab | null = null;
  workspaceSidebar: Tab | null = null;
  mailSidebar: Tab | null = null;
  sidebarSlug: string | null = null;
  /** Sidebars with something open past their edge (see MainWindow.sidebarOverlayChanged). */
  overlaid = new Set<Tab>();
  closed: string[] = [];
  /** The server draws tabs without a sidebar, as the window has a shared one. */
  shared = false;
  unread = new UnreadLedger();
  spareTimer: NodeJS.Timeout | null = null;
  /** The session ended: choosing this account signs in again, replacing it. */
  expired = false;
  host!: TabHost;

  constructor(
    readonly id: string,
    readonly partition: string,
    readonly server: ServerInfo,
    public user: ChromeUser | null,
  ) {}

  /** Every view this account has made: tabs, the spare and the sidebars. */
  allTabs(): Tab[] {
    return [
      ...this.tabs,
      ...(this.spare ? [this.spare] : []),
      ...(this.workspaceSidebar ? [this.workspaceSidebar] : []),
      ...(this.mailSidebar ? [this.mailSidebar] : []),
    ];
  }

  sidebars(): Tab[] {
    return [this.workspaceSidebar, this.mailSidebar].filter((s): s is Tab => !!s);
  }

  owns(tab: Tab): boolean {
    return this.allTabs().includes(tab);
  }
}

export const newAccountId = () =>
  `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Unread items worth a badge: inbox plus chat mentions, across the account's workspaces. */
export const accountUnread = (account: Account) => account.unread.badge();
