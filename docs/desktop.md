# Easel Desktop

An Electron app (`apps/desktop`) for macOS, Windows and Linux, laid out like Notion's: a title
bar with the sidebar toggle, search, inbox and New page over one sidebar for the whole window,
and tabs beside it, each with a page of its own. Sign in to any Easel server; the app keeps a local
copy of what you open so it starts fast and survives a dropped connection.

## How it fits together

```
BrowserWindow (frameless; traffic lights / window controls drawn over the bar)
├── the chrome: a small React app (src/renderer) — title bar, tabs, sign-in screen
├── the sidebar: one WebContentsView, 44px down on the left — /w/<slug>/desktop-sidebar
└── one WebContentsView per tab, beside it — your Easel server's real pages
```

- **Main process** (`src/main`): windows, tabs, sign-in, notifications, the dock badge, deep
  links, Spotlight. Settings live in `desktop-state.json` under the app's user-data folder.
- **The chrome** talks to the main process over `easel:chrome:*` IPC (`src/shared/ipc.ts`).
- **Pages** talk to it through `window.easelDesktop`, which the page preload exposes only on
  the server you signed in to. The contract is `packages/desktop-bridge`; the web app's side is
  `apps/web/src/ui/app/desktop-bridge.tsx`. Pages report their title, icon, sidebar width and
  state, theme and unread counts; the bar sends commands back (toggle sidebar, quick find, new
  page, inbox, settings, navigate).
- In the app, the server leaves out of its HTML the controls the bar carries (the sidebar
  toggle, New page, search), so they never flash in; `html[data-desktop]` and
  `.easel-desktop-hide` in `apps/web/app/globals.css` hide them for servers from before that.
  Chat notifications go through the OS instead of the browser's Notification API.

## The sidebar

There's one sidebar per window, beside every tab, and it doesn't reload when you switch tabs.
It's Easel's real sidebar in a view of its own:

- The app adds `EaselBridge/2` to its user agent. Seeing it, the server draws tabs without a
  sidebar, and draws the sidebar alone at `/w/<slug>/desktop-sidebar`
  (`apps/web/src/ui/app/desktop-sidebar.tsx`). Both are right from the first byte.
- Clicking in the sidebar opens the page in the tab on screen (⌘-click or middle-click for a new
  tab). Under the hood, the sidebar's router and path come from the tab: pushing a path sends it
  to the tab, and the tab's path is what the sidebar highlights.
- Things the sidebar and pages tell each other (a page renamed, trashed or favourited, New page,
  revealing the open page in the tree) are relayed between the views as `easel:*` events.
- The view is the sidebar's width. When something in it needs more room (a menu, a dialog, the
  inbox panel, dragging its edge), it stretches over the window, see-through past the sidebar,
  until that closes. Settings, search and the shortcuts sheet open in the tab instead.
- ⌘\ or the bar's toggle closes it and gives the tab the whole width. It follows the workspace
  the tab on screen is in.
- Mail has a sidebar of its own, `/mail/desktop-sidebar` (`apps/web/src/ui/mail/app/desktop.tsx`),
  shown in place of the workspace's while the tab on screen is in Mail. Mail's sidebar is drawn
  from the app's live state, so the mail tab on screen sends it what's open (the view, the inbox
  or label narrowing it, counts) and the sidebar sends back what was clicked; both pass only
  between the sidebar and the tab on screen (`activeOnly` events).
- Back and forward step through a tab's history by index. Chromium's own back skips entries a
  page added without a click in it, and a sidebar click lands in the sidebar's view, not the
  tab's.
- A server from before this (one that ignores the user agent) draws its own sidebar in each tab;
  the app notices and keeps out of the way.

## Tabs

- The tab strip starts where the sidebar ends, so the bar's left cluster sits over the sidebar
  like Notion's. Tabs are square, full height,
  and the open one runs into the page.
- Shift-, ⌘- or middle-click a link to open it in a new tab (⌘-click opens it in the
  background); right-click a link for **Open link in new tab**. Easel's own page menus have
  **Open in new tab** too.
- Right-click a tab for New Tab, Duplicate, Reload, Close, Close Tabs to the Left/Right, Close
  Other Tabs and Reopen Closed Tab. Drag tabs to reorder, middle-click to close.
- Shortcuts: ⌘T new tab, ⌘W close, ⌘⇧T reopen, ⌃Tab / ⌃⇧Tab cycle, ⌘1–9 jump, ⌘[ / ⌘] back
  and forward, ⌘\ sidebar, ⌘K search, ⌘R reload (Ctrl on Windows and Linux).

## Speed

- Tabs restore lazily: each shows a snapshot of how it last looked (a JPEG served from
  `easel-snapshot://`) until its page is ready, and only the open tab loads at start-up.
- The window, the bar and the placeholders open in the theme your pages had last time (the
  system's on first launch), so there's no white flash before a dark page.
- A spare tab is warmed up in the background, so a new tab is a client-side hop rather than a
  page load.
- A 512 MB HTTP cache, V8 code caching for Easel's scripts, and connections to the server
  opened before they're needed.

## Notifications and the badge

Chat mentions and DMs arrive as native notifications (only while the window isn't in front;
duplicates are dropped), and clicking one opens it in a tab. The dock (macOS,
Linux) or taskbar overlay (Windows) shows unread inbox items plus chat mentions. With **Keep
running in the background** on (the Easel menu on a Mac, the ☰ menu at the left of the bar on
Windows and Linux), closing the window leaves Easel in the
tray/dock so notifications keep coming.

## Deep links

The app registers `easel://`, so Raycast, Shortcuts, Alfred or a script can drive it:

| Link | Opens |
|---|---|
| `easel://open?path=/<pageId>` | A page, or any in-app path, in a new tab |
| `easel://new-page` | A new page in the workspace on screen |
| `easel://search` | Quick find |
| `easel://agent` | A new Easel Agent chat |
| `easel://agent?thread=<id>` | An Easel Agent conversation |

Links to your server (`https://easel.example.com/...`) passed to the app open in tabs too. A
link that arrives before you've signed in waits until you have.

## Spotlight (macOS)

The app puts your workspace's pages, databases and bases in Spotlight with Core Spotlight, as
its own items: search for a page in Spotlight and it opens in a tab. It lists them with Easel's
search (newest first, up to 3,000) on sign-in and every three hours, adds pages as you open
them, removes ones that are deleted or no longer shared with you, and clears everything when
you sign out or switch servers. The index never leaves the Mac. Turn it off with **Show Pages
in Spotlight** in the Easel menu.

This needs a small native addon (`native/spotlight`, Objective-C++ over Node-API). CI builds it
on macOS (`pnpm --filter @easel/desktop native:spotlight`) for both architectures and ships it
in the app's Resources; without it, the rest of the app works as before. To build it locally
you need Xcode's command line tools.

## Icons

`pnpm --filter @easel/desktop icons` draws every icon from the logo (`scripts/build-icons.mjs`):
PNGs for Windows, Linux, the tray and the badge, and `build/Easel.icon`, an Icon Composer bundle
that macOS 26 renders as **Liquid Glass** (the easel's legs, canvas and face are separate
layers, with light and dark variants). electron-builder compiles it with Xcode 26's `actool`
into the app's asset catalog, plus an `.icns` for older macOS. Open `build/Easel.icon` in Icon
Composer to fine-tune it. On an older Xcode, package with `-c.mac.icon=build/icon.png`.

## Developing

```bash
pnpm install
pnpm dev:desktop          # hot-reloading chrome; sign in to localhost:3000 or any server
pnpm --filter @easel/desktop test
pnpm --filter @easel/desktop typecheck
```

`EASEL_USER_DATA=/some/dir` runs it with a separate profile.

## Packaging and releases

```bash
pnpm --filter @easel/desktop package        # for the platform you're on
pnpm --filter @easel/desktop package:mac    # or :win, :linux
```

Installers land in `apps/desktop/release/<version>/`: DMG and ZIP (arm64, x64) on macOS, NSIS
(x64, arm64) on Windows, AppImage and .deb on Linux.

`.github/workflows/desktop.yml` builds all three on GitHub's runners whenever the desktop app
changes and uploads them as artifacts. A push to `main` that changes the app also publishes it
(a tag named `desktop-v<version>` does the same for that exact version): first as a GitHub
release, which the workflow tags itself, then to Easel's servers (see
[Downloads and the release server](#downloads-and-the-release-server)). A push to `main` builds
`apps/desktop/package.json`'s version if that hasn't been released yet, and otherwise the next
patch after the newest release, so every installed app updates to it on its own. Apps only
install a version higher than their own, so a released version is never rebuilt in place. Builds are unsigned
unless these secrets exist:

| Secret | For |
|---|---|
| `CSC_LINK`, `CSC_KEY_PASSWORD` | macOS signing: a Developer ID Application certificate as a base64 .p12 |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarisation |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows signing |

Without a certificate, macOS builds are signed ad hoc (Apple silicon won't run an app with no
signature at all, and calls it "damaged"). macOS still doesn't know who made them, so the first
time you open one, choose **Open Anyway** under System Settings → Privacy & Security, or clear the
download flag with `xattr -dr com.apple.quarantine /Applications/Easel.app`.

### Downloads and the release server

Releases live on Easel's own servers, not GitHub. The Worker serves them out of R2
(`apps/web/src/server/desktop`), before Next.js, so the big files stream straight from the
bucket:

| Path | What it is |
|---|---|
| `/download` | The download page. It picks the build for the computer you're on (Apple silicon or Intel, Arm or x64), redraws the window in its drawing to match, and walks you through the install once the download starts |
| `/desktop/release.json` | The newest release: version, notes and every installer with its size and SHA-256 |
| `/desktop/update/<file>` | electron-updater's feed (`latest*.yml`), blockmaps, installers and update zips. Single byte ranges are honoured, so updates download only what changed |
| `/desktop/latest/<target>` | A redirect to the newest installer: `mac`, `mac-x64`, `windows`, `windows-arm64`, `linux`, `linux-arm64`, `linux-deb`, `linux-deb-arm64` |

In R2 (the `FILES` bucket), `desktop/files/` holds every file ever published (their names carry
the version, so they never change, and older blockmaps stay for differential updates),
`desktop/latest/` holds the newest feed and `release.json`, and `desktop/releases/<version>/`
keeps each release's `release.json`.

The release job runs `pnpm desktop:publish --dir <folder> --notes <notes.md>`
(`apps/web/scripts/publish-desktop-release.ts`). It checks every file the feed names is there,
uploads the files, then the feed and `release.json` last, so a release goes live in one step. It
needs the production environment's `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. You can run
it by hand with wrangler logged in (`--dir` is relative to `apps/web`, so pass an absolute path;
`--dry-run` lists what it would upload, `--local` writes to the local bucket for `pnpm dev`).

A self-hosted server with no release in its own bucket sends `/desktop/…` and its download page to
Easel's release server instead (`DESKTOP_RELEASE_SERVER`, `https://easel.zippee.me` by default;
`off` for none), so `/download` works everywhere. `next dev` doesn't run the Worker, so locally
the page renders but its links 404.

### Updates

The app updates itself from Easel's release server (`src/main/updater.ts`, using
`electron-updater`'s generic provider pointed at `https://easel.zippee.me/desktop/update`). It
always uses that server, whichever Easel you sign in to, so a server you only use can never hand
you a different app. It checks 10 seconds after launch, every four hours, and when you choose
**Check for Updates…** (the Easel menu on a Mac, Help on the other platforms, or the ☰ menu
on Windows and Linux).

- **Windows, Linux AppImage:** the update downloads in the background. When it's ready, the title
  bar shows **Update ready · Restart**; the update installs on restart, or on quit if you don't
  restart. A `.deb` install goes through electron-updater's package updater, which is untested
  here; if an update fails, the error is logged and nothing is shown.
- **macOS, signed with a Developer ID:** the same as Windows (Squirrel.Mac installs the update).
- **macOS, ad-hoc signed (no `CSC_LINK`):** Squirrel.Mac can't install into an app that isn't
  signed by a Developer ID, so the app doesn't download anything. The title bar shows **Update
  available · Download**, which opens the download page. CI marks these builds with
  `easelUnsignedMac` in `package.json` (`-c.extraMetadata.easelUnsignedMac=true`), and tells the
  download page (`--unsigned-mac`) so it explains **Open Anyway**.

The update card's notes come from `/desktop/release.json`. Errors such as no connection, or no
release published yet, are logged and not shown, except for a check you asked for. Updates are
never checked in `pnpm dev:desktop`. Set `EASEL_DISABLE_UPDATES=1` to turn them off, or
`EASEL_UPDATE_SERVER=https://…` (or `http://localhost:…`) to update from another server.

`RELEASE_SERVER` in `src/main/update-mode.ts` and `publish.url` in `electron-builder.yml` name the
server; keep them in step. Every release is also published as a GitHub release, as an archive;
installed copies never read it.

To release: merge to `main`. Patch versions count up on their own; for a minor or major release,
bump `version` in `apps/desktop/package.json` in the same change.
