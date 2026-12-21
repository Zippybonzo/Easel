/** Closes the settings dialog from anywhere (after "Edit in sidebar", say). */
export const CLOSE_SETTINGS_EVENT = "easel:close-settings";

/** Easel Desktop's title-bar Inbox button: the sidebar opens its inbox (or the inbox screen). */
export const DESKTOP_INBOX_EVENT = "easel:desktop-inbox";

/**
 * Easel Desktop's sidebar is a view of its own, a strip beside the page. A toast raised there
 * travels to the tab on screen and shows centred there (TOAST_EVENT); pressing its action
 * there sends the press back (TOAST_ACTION_EVENT), because the action's code lives in the
 * sidebar. See src/ui/toast.tsx.
 */
export const TOAST_EVENT = "easel:toast";
export const TOAST_ACTION_EVENT = "easel:toast-action";

/**
 * Easel Desktop: the pointer reached a chat room's row in the sidebar's view. The sidebar has
 * its own page (and its own message cache), so the hint travels to the tab on screen, which is
 * where the room will open, and that tab loads the room's messages ahead of the click.
 */
export const CHAT_PREFETCH_EVENT = "easel:chat-prefetch";

/** Desktop's sidebar to the tab on screen: the pointer reached a link, fetch its page ahead. */
export const PAGE_PREFETCH_EVENT = "easel:page-prefetch";
