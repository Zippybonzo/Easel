import { Menu, type MenuItemConstructorOptions, app, shell } from "electron";
import { spotlightSupported } from "./spotlight";
import { settings } from "./store";
import type { MainWindow } from "./window";

/**
 * The app menu. Its accelerators work wherever focus is (title bar or page). Page-level
 * shortcuts that Easel already handles (⌘K, ⌘\, ⌘⇧N, ⌘,) stay with the page; the menu only
 * names them, through the bridge, so they're discoverable.
 */
export function buildMenu(
  main: () => MainWindow | null,
  signOut: () => void,
  checkUpdates: () => void,
): Menu {
  const mac = process.platform === "darwin";
  const on = (fn: (w: MainWindow) => void) => () => {
    const w = main();
    if (w) fn(w);
  };

  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { label: "Check for Updates…", click: checkUpdates },
              { type: "separator" },
              {
                label: "Settings…",
                accelerator: "Cmd+,",
                click: on((w) => w.command({ type: "settings" })),
              },
              {
                label: "Keep Running in the Background",
                type: "checkbox",
                checked: settings().get("runInBackground"),
                click: (item) => settings().set("runInBackground", item.checked),
              },
              ...(spotlightSupported()
                ? [
                    {
                      label: "Show Pages in Spotlight",
                      type: "checkbox" as const,
                      checked: settings().get("spotlight"),
                      click: (item: Electron.MenuItem) =>
                        main()?.spotlight.setEnabled(item.checked),
                    },
                  ]
                : []),
              { type: "separator" },
              { label: "Sign Out", click: signOut },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "New Tab", accelerator: "CmdOrCtrl+T", click: on((w) => w.newTab()) },
        {
          label: "New Page",
          accelerator: "CmdOrCtrl+Shift+N",
          registerAccelerator: false,
          click: on((w) => w.command({ type: "new-page" })),
        },
        { type: "separator" },
        {
          label: "Reopen Closed Tab",
          accelerator: "CmdOrCtrl+Shift+T",
          click: on((w) => w.reopenClosedTab()),
        },
        { label: "Close Tab", accelerator: "CmdOrCtrl+W", click: on((w) => w.closeActiveTab()) },
        ...(mac
          ? []
          : ([
              { type: "separator" },
              {
                label: "Settings",
                accelerator: "Ctrl+,",
                registerAccelerator: false,
                click: on((w) => w.command({ type: "settings" })),
              },
              { label: "Sign Out", click: signOut },
              { type: "separator" },
              { role: "quit" },
            ] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "selectAll" },
        { type: "separator" },
        {
          label: "Search",
          accelerator: "CmdOrCtrl+K",
          registerAccelerator: false,
          click: on((w) => w.command({ type: "quick-find" })),
        },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Toggle Sidebar",
          accelerator: "CmdOrCtrl+\\",
          registerAccelerator: false,
          click: on((w) => w.command({ type: "toggle-sidebar" })),
        },
        { label: "Inbox", click: on((w) => w.command({ type: "inbox" })) },
        { type: "separator" },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: on((w) => w.reload()) },
        { type: "separator" },
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: on((w) => w.zoom(0)) },
        { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: on((w) => w.zoom(1)) },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: on((w) => w.zoom(-1)) },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged
          ? []
          : ([
              { type: "separator" },
              {
                label: "Developer Tools",
                accelerator: mac ? "Alt+Cmd+I" : "Ctrl+Shift+I",
                click: on((w) => w.openDevTools()),
              },
            ] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: "History",
      submenu: [
        // The page handles these itself, and only when you're not typing (⌘[ outdents text).
        {
          label: "Back",
          accelerator: "CmdOrCtrl+[",
          registerAccelerator: false,
          click: on((w) => w.back()),
        },
        {
          label: "Forward",
          accelerator: "CmdOrCtrl+]",
          registerAccelerator: false,
          click: on((w) => w.forward()),
        },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        {
          label: "Next Tab",
          accelerator: "Ctrl+Tab",
          click: on((w) => w.cycleTab(1)),
        },
        {
          label: "Previous Tab",
          accelerator: "Ctrl+Shift+Tab",
          click: on((w) => w.cycleTab(-1)),
        },
        ...Array.from({ length: 9 }, (_, i) => ({
          label: i === 8 ? "Last Tab" : `Tab ${i + 1}`,
          accelerator: `CmdOrCtrl+${i + 1}`,
          visible: false,
          click: on((w) => w.selectTabAt(i)),
        })),
        ...(mac
          ? ([{ type: "separator" }, { role: "front" }] satisfies MenuItemConstructorOptions[])
          : []),
      ],
    },
    {
      role: "help",
      submenu: [
        ...(mac
          ? []
          : ([
              { label: "Check for Updates…", click: checkUpdates },
              { type: "separator" },
            ] satisfies MenuItemConstructorOptions[])),
        {
          label: "Keyboard Shortcuts",
          accelerator: "CmdOrCtrl+/",
          registerAccelerator: false,
          click: on((w) => w.command({ type: "shortcuts" })),
        },
        {
          label: "Easel on GitHub",
          click: () => void shell.openExternal("https://github.com/zippybonzo/easel"),
        },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
