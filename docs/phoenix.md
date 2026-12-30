# Easel Phoenix

A native desktop client (`apps/phoenix`) for macOS, Windows and Linux. The whole interface is drawn
in Rust with [GPUI](https://crates.io/crates/gpui), the GPU renderer behind the Zed editor. There is
no HTML in it; everything on screen comes from Easel's APIs and WebSockets. It lives alongside
[Easel Desktop](desktop.md), the Electron app, which is still the one people download.

The one exception is content that is a web page to begin with: HTML emails and
embeds such as YouTube or Figma. Those go in the system's webview, only inside their own box and only
while one is on screen.

It should look like the web app, and be quicker than it everywhere. When the two differ and Phoenix
isn't clearly better, the web app is right.

## Mail

`crates/mail` is the web app's Mail: its views and folders, the list, conversations, labels, search
and writing. HTML bodies are cleaned (`html.rs`) and shown in the system's webview, under a policy
that lets nothing run and loads pictures from elsewhere only when asked. Changes show at once and
are saved behind (`changes.rs`). Still in the browser: settings, connecting an inbox, drafts and
filter chips.

## Where things are

```
crates/model       what the API sends, as types
crates/client      HTTP, WebSockets, signing in, the disk cache
crates/doc         a page's Yjs document: reading it, editing it, syncing it
crates/ui          theme, fonts, icons, buttons, fields, menus, images
crates/core        what screens share: Store, Route, Screen, settings, the session
crates/actions     what can be done to a page from anywhere: its menu, moving, renaming, making
crates/editor      the page editor
crates/pages       the page screen: cover, icon, top bar, connection
crates/<feature>   calendar, chat, databases, inbox, mail, search, settings
crates/app         the window: signing in, the sidebar, history, shortcuts
```

A crate only depends on those above it, and features never depend on each other. That is so
several people can work at once: a feature is its own crate, and a new one touches
`crates/app/src/screens.rs` in one line.

## Adding a screen

Each feature crate exports a function that makes a `Screen`. Until it's built it returns
`elsewhere(route, cx)`, which says so and offers the browser.

- Read and change data through `store(cx)`, an `Entity<Store>`. Subscribe to `StoreEvent` to hear
  about changes. Data only your feature needs belongs in your own crate.
- Go somewhere with `go(Route::…, cx)`, or `follow(route, event.modifiers(), cx)` for a click on a
  link, which opens a tab when ⌘ is held. Never reach for the window's code.
- To open a page at one of its blocks, `go_to_block(&page, block, cx)`. The page takes it with
  `Store::take_jump` when it's drawn, or on `StoreEvent::Jump` when it's already open.
- For a page's menu use `PageMenu` from `crates/actions`, so it's the same wherever a page shows.
- `Store::name_screen` names a screen's tab, for one that isn't a page.
- `top_bar(icon, title, cx)` is the bar across the top of a screen that isn't a page.
- Take every colour from `cx.theme()`. The tokens are generated from the web app's
  `src/ui/tokens.css` at build time (`crates/ui/build.rs`), so a change there changes both apps.
- The title bar (tabs, back and forward, hiding the sidebar) is the window's. A screen starts below
  it and fills the rest.
- `Screen::with_sidebar` puts a view where the workspace's sidebar goes, as Mail does.
  `Screen::on_command` gets a screen asked first about ⌘K, ⌘⇧N and ⌘/.
- Give anything clickable a `role` and an `aria_label`.
- Lists that can be long use `list` or `uniform_list`, which lay out only what's on screen.
- Implement `Screen::on_shown` to let go of connections when the screen is left. The window keeps
  the last sixteen screens alive, which is why going back is instant.
- Draw what's in `store.cache` first, then ask the server. A screen shouldn't open on a spinner
  twice.

A database page belongs to `crates/databases`: `body(id, window, cx)` is what `crates/pages` shows
below its top bar. A row's page gets its properties under the title from `row_strip(database, row,
cx)`, which other features use too. The crate draws tables, boards, lists, galleries, calendars and
charts; the other layouts offer the browser. A formula is edited as text and the server works out
its type.

## The sidebar

`crates/app/src/sidebar` draws the person's own layouts from the same saved preferences as the web
app. Chat's channels and direct messages (`sidebar/rooms.rs`) come from `phoenix_chat::rooms`, and
can be moved between sections from their menus, though not yet by dragging. Still missing from it:
the assistant's chat and agents.

## How a page opens

1. The window opens with what was on screen last time, from the cache: the sidebar, the page, and its
   Yjs document. The network hasn't been touched yet.
2. The session comes from the system keychain, and `/api/me` and the sidebar refresh behind it.
3. The page's WebSocket (`/ws/:pageId`) opens. Both sides send what the other lacks, so edits made
   offline go up and everyone else's come down.
4. Hovering a page in the sidebar fetches it, so a first visit is ready by the time it's clicked.

Edits are saved to the cache within a second and when quitting. An edit made offline is sent the
next time that page is open and online. Signing out deletes the cache, unsent edits included.

## Shared parts

`crates/ui` has every small piece, so screens don't draw their own. `cargo run -p phoenix-ui
--example gallery` shows them all in one window (add `dark` for the dark theme), and
`examples/gallery.rs` is how each is asked for.

- **Overlays.** Keep a `Spot` for each button that opens something and mark the button with it
  (`.spot(&self.more)`). `Menu::show(&self.more, …)`, `open_popover(&self.more, view, …)` and
  `open_dialog(view, width, …)` do the rest: placing, flipping, the keyboard, Escape, presses
  outside and the animations. The window draws them, so the view that opened one holds nothing.
  `Place` is for anything finer: above, beside, over a cell, at a caret, at the pointer.
- **Views that go in one** implement `Focusable` and emit `DismissEvent` when they're finished.
  Suggestions that follow typing use `open_popover_unfocused`, which leaves the keyboard alone.
- **`Confirm`** asks before something that can't be undone. **`Toast`** says what happened, with an
  Undo that ⌘Z also presses.
- **Pickers:** `PickList` (search, sections, several at once, create), `DatePicker`, `EmojiPicker`,
  `IconPicker`, `ColorGrid`. `dates` reads dates as people type them.
- **Fields:** `TextInput`, `TextArea`, `Select`, `Checkbox`, `Switch`, `Slider`, `Segments`,
  `RadioGroup`, with `labelled` and `setting` for laying them out.
- **`open_cover`** fills the whole window, over everything.
- Observe the `OverlayOpen` global to know that something is open. A system webview always
  covers what the app draws, so it has to hide or leave gaps meanwhile: `overlays_on_screen` says
  where menus are and whether a dialog is open, and `Toast::on_screen` where toasts are.

## The editor

`crates/editor` draws a `phoenix_doc::PageDoc` and edits it. It knows nothing of the network: the
page screen feeds it frames and sends what it queues, and answers what it asks for (people, pages,
uploads, web boxes) through the `Host` trait. `src/lib.rs` says what each file is for.

A small editor for a field inside something else, such as a message being written, comes from
`Editor::from_blocks(host, &json, Compact { placeholder, blocks }, window, cx)`. It has no title
or side handles, is as tall as what's in it and syncs nowhere; read it back with `blocks_json()`.
`blocks` limits the slash menu (empty for all of it), and ⌘/Ctrl+Enter is left for whatever it's in,
except on a to-do. It has no scrolling of its own, and only a GPUI `list` around it will follow the
caret. `cargo run -p phoenix-editor --example compact` shows one.

Mermaid previews, video and audio playback and PDF pages aren't drawn yet.

Web embeds need the webview helper beside the app
(`cargo build -p phoenix-webview-host --features wry`, and `libwebkit2gtk-4.1-dev` on Linux). Under
Xvfb they're black unless `WEBKIT_DISABLE_COMPOSITING_MODE=1` is set.

## Chat

`crates/chat` is Easel Chat: the home screen, conversations, the composer, side panels, search, the
room dialogs and chess. A room's socket is only open while someone else is in the room, as on the
web, so messages posted by a script with nobody present appear on the next visit. To try live
updates, run a second copy with its own `EASEL_PHOENIX_DATA`, signed in as someone else.

Chess differs from the web app in two places. The engine that reviews a game is a small one of
Easel's own in Rust (`chess/engine.rs`), not Stockfish, so its grades won't always match the web's.
The pieces are vector outlines taken from DejaVu Sans.

## Settings, updates and switching

`crates/settings` draws Settings (this computer and Phoenix itself; the account and workspace are
changed on the web), Templates (the workspace's own; the built-in gallery is on the web) and Trash.

Easel Desktop offers to switch once the release server lists a build at `/desktop/phoenix.json`
(`apps/desktop/src/main/phoenix-release.ts` has the shape), which it doesn't yet. It starts Phoenix
with the session on standard input and quits; Settings → Switch back starts it again. To try that with
a build of your own, run Easel Desktop with `EASEL_PHOENIX_APP=/path/to/easel-phoenix`.

"Check for updates" reads the same list (`EASEL_UPDATE_SERVER` points it elsewhere) and downloads a
newer build in the browser. Phoenix doesn't replace itself.

## Signing in

"Continue in your browser" opens `/auth/native` with a PKCE challenge and a loopback port, so
every way of signing in the server offers works, in the browser people already use. The browser sends a
short-lived code to the app on `127.0.0.1`, which exchanges it for an ordinary session
(`apps/web/src/server/auth/native.ts`). A username and password also work, in the app itself. The
session is kept in Keychain, Credential Manager or the Secret Service, or in a file only you can read
where Linux has no such service.

## Running it

```bash
cd apps/phoenix
EASEL_PHOENIX_SERVER=http://localhost:8787 cargo run
```

| Variable | |
|---|---|
| `EASEL_PHOENIX_SERVER` | the Easel server (default `https://easel.zippee.me`) |
| `EASEL_PHOENIX_DATA` | where settings and the cache go, for a second copy that doesn't share yours |
| `EASEL_PHOENIX_LOG` | log filter; `phoenix=debug,easel_phoenix=debug` logs how long starts and switches take |

Linux needs `libxkbcommon-x11-dev libx11-xcb-dev libwayland-dev libfontconfig-dev libvulkan-dev`.
macOS needs Xcode, for the Metal compiler.

For a server to point it at, use the local preview in the [README](../README.md) with
`--var APP_URL:http://localhost:8787`.

`cargo build --profile bench-app` is release speed without the link time. Measure with that: a debug
build is several times slower.

### Driving it from a script

`--features driver` lets a script click and type, which is how to check a change without a person at
the screen. Set `GPUI_KIT_DRIVER=socket:/tmp/phoenix.sock` and send it lines such as
`click 92 458`, `type "hello"`, `key ctrl-z`, `scroll 700 500 0 -600`, `wait 300`, `quit`. On Linux
run it under `Xvfb` and take screenshots of that; the driver's own `screenshot` isn't there yet.

## Tests

- `cargo test --workspace` covers documents, the editor's editing, routes, and the cache.
- `scripts/doc-fixtures.ts` checks documents against the web app's own reader and writer, in both
  directions. Run it after changing `crates/doc`; its header says how.
- `EASEL_TEST_SERVER=… EASEL_TEST_LOGIN=user:password cargo test -p phoenix-client -- --ignored`
  signs in to a real server and edits a page.

`.github/workflows/phoenix.yml` runs the first of these with `cargo fmt` and `clippy`, and builds
the app for all three systems, the Mac one for both chips. The builds are workflow artifacts,
unsigned, and not released.

## Icons, fonts and emoji

`scripts/build-emoji.ts` writes the emoji picker's list from the web app's. `scripts/build-icons.tsx` and `scripts/build-fonts.py` make what's in `crates/ui/assets`. The two
extra faces exist because GPUI can't space letters: one is Inter set 1% tighter for headings, the
other JetBrains Mono at the size of inline code.
