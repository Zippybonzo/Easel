# UI tokens

All tokens live in `src/ui/tokens.css` and are the only place colour, spacing or shadow values
are defined. Dark values are set on `:root[data-theme="dark"]`; a script in the root layout
stamps `data-theme` before paint so there is no flash.

## Themes

`data-theme` is `light`, `dark` or `amoled`. The user's choice (`light`, `dark`, `amoled` or
`system`) lives in `localStorage` under `easel-theme`; `system` resolves to light or dark from the
OS. The root layout script and `applyTheme()` in `src/ui/app/providers.tsx` set `data-theme`,
`color-scheme` (light, or dark for dark and AMOLED) and every `<meta name="theme-color">`
(`#ffffff`, `#191919`, `#000000`).

AMOLED shares the dark block (`:root[data-theme="dark"], :root[data-theme="amoled"]`) and then
overrides only surfaces: `#000` page, `#0a0a0a` sidebar, `#121212` secondary, stronger hover,
border and popover-ring values, and darker block backgrounds for the ten named colours. A new dark
token is added once, in the shared block. CSS that targets dark mode outside `tokens.css` must
match both: `:is(:root[data-theme="dark"], :root[data-theme="amoled"])`. In TypeScript, `useTheme()`
reports AMOLED as `theme: "dark"` (what BlockNote needs) and the exact choice as `preference`.

## Colour

| Token | Light | Dark |
|---|---|---|
| `--text-primary` | `rgb(55,53,47)` | `rgba(255,255,255,0.81)` |
| `--text-secondary` | `rgba(55,53,47,0.7)` | `rgba(255,255,255,0.5)` |
| `--text-tertiary` | `rgba(55,53,47,0.5)` | `rgba(255,255,255,0.36)` |
| `--bg-primary` | `#ffffff` | `#191919` (AMOLED `#000000`) |
| `--bg-sidebar` | `#f7f7f5` | `#202020` (AMOLED `#0a0a0a`) |
| `--bg-hover` | `rgba(55,53,47,0.08)` | `rgba(255,255,255,0.055)` |
| `--bg-active` | `rgba(55,53,47,0.12)` | `rgba(255,255,255,0.103)` |
| `--border` | `rgba(55,53,47,0.09)` | `rgba(255,255,255,0.094)` |
| `--accent` | `rgb(35,131,226)` | same |
| `--selection` | `rgba(35,131,226,0.28)` | `rgba(35,131,226,0.35)` |
| `--search-highlight` | `rgba(255,196,0,0.42)` | `rgba(255,196,0,0.3)` |
| `--accent-fill` / `-hover` | `rgb(0,117,211)` / `rgb(0,104,190)` | same |
| `--accent-text` | `rgb(0,117,211)` | `rgb(35,131,226)` |
| `--danger-fill` | `rgb(205,60,60)` | same |
| `--danger-text` | `rgb(196,52,52)` | `var(--danger)` |

White text on `--accent` is 3.9:1, under the 4.5:1 text needs, so anything filled with the
accent under white text (primary buttons, the database "New" split button, badges, the landing
page button) uses `--accent-fill` (4.7:1), and accent-coloured words on a light surface use
`--accent-text`. The same split applies to red: `--danger-fill` under white text, `--danger-text`
for red words. `--accent` and `--danger` stay for rings, bars, dots and checkboxes, which need 3:1.

`--emoji-ink` is an opaque ink (`rgb(55,53,47)` light, `#fff` dark). Colour emoji are painted
with the alpha of the text colour around them, so an emoji inside secondary or tertiary text comes
out washed. Anything that draws an emoji as an icon sets `text-[var(--emoji-ink)]`; `PageIcon` and
`TeamspaceIconDisplay` already do.

Ten named colours each have a text token (`--color-text-blue`), a block background token
(`--color-bg-blue`) and a chip token (`--chip-blue`): default, gray, brown, orange, yellow,
green, blue, purple, pink, red.

## Type

| Use | Size / weight |
|---|---|
| Page title | 40px / 700 |
| Heading 1 | 30px / 600, 2em top margin |
| Heading 2 | 24px / 600, 1.4em top margin |
| Heading 3 | 20px / 600, 1em top margin |
| Body | 16px / 1.5 |
| Small text mode | 14px |
| Sidebar, properties | 14px |
| Captions, hints | 12px |

Fonts: `--font-sans` (Inter, loaded by `next/font` and exposed as `--font-inter`), `--font-serif` (Georgia fallback), `--font-mono`.

## Layout

`--editor-width: 708px`, `--sidebar-width: 240px` (drag 180–480), `--topbar-height: 45px`,
`--panel-width: 380px`. Pages can also be narrow (`--page-narrow-width: 560px`), wide
(`--page-wide-width: 960px`) or full width; both tokens live in `src/ui/styles/page-layout.css`.

Page chrome is drawn by `PageFrame` (`src/ui/app/page-frame.tsx`) for the live page, the loading
skeleton, page history and published pages, so all four share one geometry. Its data attributes
(`data-page-header`, `data-cover-height`, `data-icon-size`, `data-icon-position`,
`data-title-size`, `data-page-width`, …) drive the rules in `page-layout.css`. Header presets:
Classic (icon overlaps the cover by half its box, 86px box / 78px icon), Centered, Compact (icon
inline with the title at 1.2em, 48-56px top padding), Banner (title and icon on the bottom of a
tall cover over a black 0-58% scrim, white text) and Minimal (no icon row, title at 0.75x).
Cover heights are 0.6x, 1x, 1.4x of `--cover-height`, and Hero is the larger of 1.6x and 62vh.
Title sizes are 0.75x, 1x and 1.3x of `--title-size`. The Customize page panel is a 316px
floating panel on the right (a bottom sheet on phones) that previews every change live. Sidebar and menu rows are 30px tall (the sidebar's `--sidebar-row`, 26px
in compact density and 34/30px on touch screens, set in `src/ui/styles/sidebar.css`), with 8px
radius and a 12px indent step. Block padding is 3px vertical with a 1px top margin. The drag handle
and `+` sit at `left: -44px` and fade in over 100ms.

Workspace screens that are not pages (Home, Inbox, Updates, Trash, Bases, Templates, Search) sit
in `Screen` (`src/ui/app/screen.tsx`): `narrow` (760px) for lists you read down, `wide` (960px)
for grids, both with a 16px gutter on phones and 48px above the title. `ScreenHeader` draws the
28px title, an optional line under it and the actions on the title's baseline; `ScreenSection` is
the small heading over a group of rows or cards. A new screen uses these rather than its own
container, so every screen starts at the same height.

## Radius and shadow

`--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`. Buttons, icon buttons, inputs, menu
rows and list rows are 8px, popovers, menus, cards and the editor's floating toolbars are 12px,
dialogs are 14px, and chips and checkboxes stay at 3-4px. Nested radii shrink with the padding between them, so a menu
with 4px padding has 12px corners around 8px rows.
`--shadow-popover` is a soft three-layer shadow (hairline ring, tight contact shadow, wide
diffuse shadow); `--shadow-card` and `--shadow-card-hover` are the board and gallery card
shadows.

## Motion

Easel moves the way Notion does: quickly, quietly, and never in the way of input. Reveals are
80-200ms, entrances ease out, exits are faster than the entrance and start leaving at once (no
slow-start curve, so closing never feels laggy), nothing bounces
or overshoots, and no animation ever delays a click or a keystroke (exiting layers drop
`pointer-events`). The only transition longer than 200ms is the sidebar collapsing. Every rule
lives in `app/globals.css` ("Motion") and is driven by Radix `data-state` / `data-side`
attributes, with no animation library.

Tokens (`src/ui/tokens.css`): `--ease-out` (fades, pops, collapses; `cubic-bezier(.2,0,0,1)`),
`--ease-spatial` (sidebar, peeks, panels, sheets; `cubic-bezier(.32,.72,0,1)`), `--ease-exit`
(exits), `--dur-hover` 90ms, `--dur-press` 70ms, `--dur-pop-in` 110ms, `--dur-pop-out` 80ms,
`--dur-modal` 160ms, `--dur-modal-out` 100ms, `--dur-fade` 150ms, `--dur-collapse` 180ms,
`--dur-toast` 200ms, `--dur-panel` 200ms, `--dur-sidebar` 240ms. Tailwind's own `transition-*`
utilities default to `--dur-hover` / `--ease-out`, so a bare `transition-colors` matches
`.easel-hover`.

| Surface | Motion |
|---|---|
| Menus, dropdowns, popovers, selects, context menus (`.easel-popper`) | fade and scale .96 to 1 in 110ms from the trigger side (`--radix-popper-transform-origin`) with a 4px slide away from the trigger; exit 80ms fade and scale .98. BlockNote's own shadcn menus are bridged onto the same rule. |
| Dialogs, quick find, template gallery (`.easel-overlay`, `.easel-modal`) | overlay fades 150ms; content fades, rises 6px and scales .985 to 1 in 160ms (quick find in 110ms); exit 100ms. Phones: bottom sheet / drawer 200ms, exit 100ms. |
| Tooltips (`.easel-tooltip`) | 500ms open delay, then a 110ms fade. Moving to a neighbouring trigger within 500ms opens it with no animation (`instant-open`) and drops the closing one, so there is no flicker. Never shown on touch screens. |
| Toasts | rise 8px and fade in 200ms; the slot grows from 0 so the stack glides up; exit 120ms fade while the slot collapses in 160ms. |
| Sidebar | collapsing eases the margin so the page widens with it (240ms) while the sidebar fades in 150ms. Collapsed, hovering the left edge peeks a floating, rounded sidebar that slides in from the left and out again after a 220ms grace (unless the user turned "Open on hover when closed" off). Nothing animates until the stored state has painted. Tree children, teamspaces and sections open with a 180ms height and fade (`collapseClass` in `sidebar.tsx`); chevrons rotate 90deg (`.easel-chevron`). Row actions (`…`, `+`) and section actions fade in on hover and stay visible on touch. Every `+` (section, teamspace, page row) makes a page in one click; a database, base or template comes from the `…` and right-click menus, which carry the same "New … inside" entries. The resize hairline appears 120ms after hover. |
| Editor toggles | the chevron turns 180ms; children transition `height` and `opacity` (`interpolate-size`, `display ... allow-discrete`). Only while `<html data-toggling>` is set, so documents that load with open toggles do not animate. |
| Side peek, comments and history panels | the peek slides in from the right edge in 200ms and out in 80ms; the panel slot animates its width so the page beside it eases over. The centre peek is a dialog. |
| Databases | switching view never shows a skeleton when the data is warm: every view's last rows are cached for the session and sibling views are prefetched (on idle and on tab hover), so a switch paints the cached rows at once with a 120ms settle (opacity .5 to 1) and revalidates quietly. A cold view is mounted hidden while the previous view stays on screen, dimming to .55 only if the wait passes 150ms; layout code is preloaded so it never suspends. Only a genuinely cold first load shows the wireframe (after the 120ms grace), which leaves with a 150ms fade (no wipe) and is clipped to the content, so no skeleton trails under a short table. The open view is in the URL (`?v=`, or the `/v/<id>` segment), pushed on switch so back and forward step through views. Filter chips under the toolbar open and close with a `--dur-collapse` height and fade (`.easel-collapse-rows`); new filter rules fade in. Rows and cards added after a view has settled fade in (`.easel-row-in` inside `[data-settled]`); a picked-up board card lifts (rotate 2deg, scale 1.02, popover shadow, 120ms), the column under it tints, and it drops with a 160ms settle; horizontal boards fade the edge that has more columns past it (`.easel-edge-fade`); checkbox fills ease and the tick wipes in left to right (140ms); row hover background, gutter controls and checkboxes ease over `--dur-hover`. |
| Page load | skeletons stay invisible for 120ms so fast loads never flash one, then fade in with a faint shimmer; a page body loading anywhere (route, editor, row peek, read-only) uses the one `PageBodySkeleton`, so nothing changes shape as it hands over; a database view keeps its wireframe up to 30s while its rows are on the way rather than showing an empty table; the editor, the arriving page (`app/(workspace)/template.tsx`), covers and card images fade in once loaded (`FadeImage`, `useImageReady`). A page's body never waits on its live connection to be seen: the copy the server sent with the page shows read-only at once, and the live editor mounts hidden under it and takes over once it has drawn the document, with no blank frame (`SavedPreview` in `src/editor/editor.tsx`). A page opened before in this browser is editable straight from its stored copy (IndexedDB) when that copy is current (the viewer made the last edit, or the copy matched the server after it), and Yjs merges the server's state on sync; following any page link also starts fetching its comments, which the editor needs before it opens. A page in a database gets its database's schema and its own values with the page, and a database view loads the row panel's code while idle. Scripts, styles and fonts are cached for a year (`public/_headers`). |
| Quick find results | while a search is in flight the previous rows dim to .5 over `--dur-hover` (no empty state, three skeleton rows when there is nothing to dim); "No results found" only shows once a response with zero hits has arrived. |
| Disclosures (login "Trouble signing in?") | the chevron turns over `--dur-collapse` (`.easel-chevron`); the content opens with a `grid-template-rows` 0fr to 1fr height and a `--dur-fade` fade, same as the sidebar tree. |
| Share dialog | skeleton rows shaped like the final content reserve its height; the loaded body fades in (`easel-fade`) so nothing jumps. The panel slot is `contain: layout paint` with `will-change: width` so the page beside it reflows once per frame at most. |
| Not-found and error screens (`StatusScreen`) | fade in with `easel-fade`; the brand mark, a short message and a neutral outline button. |
| Buttons and rows | hover background appears at once and eases out over `--dur-hover`; pressed buttons dip to scale .96 and darken (`.easel-press`). |

Hover states never move layout; space is always reserved. The one deliberate exception to the
200ms ceiling besides the sidebar is the comment-jump highlight (600ms), which is an attention
cue rather than a response to input.

**Arrivals** are the other exception, and the only expressive motion in the app. A few
infrequent moments stage their parts in: children of `.easel-arrive` enter `--arrive-step`
(100ms) apart with opacity, 4px of blur and a 12px rise over `--dur-arrive` (300ms,
`--ease-out`). They're used on the first Home of a tab session (`ArriveOnce`,
`src/ui/arrive-once.tsx`, which the root layout's pre-paint script remembers in sessionStorage
so a reload or a second visit appears in place), the sign-in column and its illustration (not
when the page comes back with an error, so the message reads at once), and onboarding moments.
`.easel-conjure` is the same idea for one thing the person just brought into being, such as the
icon "Add icon" picks: opacity, scale .25 and 4px of blur to rest. Nothing a person repeats
often ever uses either. The hidden state lives only in the keyframe, so content whose animation
never runs is still visible, and without `prefers-reduced-motion: no-preference` only the opacity
fade remains (which the reduce block then collapses). `tests/unit/motion.test.ts` holds both
rules.

Switching theme pauses every transition for two frames (`applyTheme()`), so the colour change is
one clean cut instead of every hover transition firing at once.

`prefers-reduced-motion: reduce` (macOS Reduce motion, Windows with animations off) stops
motion without making things snap. Transitions keep only opacity and colour, so anything that
would move or resize changes at once; every animation stops at once on its end state, except the
surfaces that come and go (menus, dialogs, overlays, tooltips, panels, the inbox, toasts, sheets,
drawers and the AI arrivals), whose entrances and exits are redefined as plain cross-fades of the
same length. Both live in the block at the end of `app/globals.css`, after the keyframes it
replaces; a new surface that should fade joins its `:not(...)` list with an opacity-only twin of
its keyframes. Smooth scrolling is off. The end states are unchanged, so nothing depends on an
animation finishing. `dragDropAnimation()` and `usePresence()` in `src/lib/motion.ts` are the two
JS helpers; the latter keeps something mounted for its exit.

## Anticipation

The interface does the obvious next thing so nobody has to work out how it works. When adding a
screen, look for the decision it can take off someone's hands. What exists today:

- The sidebar opens every ancestor of the open page and scrolls its row into view, however you
  arrived (search, a link, a mention, Back). ⌘⇧N goes through the sidebar's own create path, so
  the new page appears in the tree at once with the caret in its title.
- Quick find leaves out the page you're on, so ⌘K then Enter takes you back to the previous one.
  When nothing matches, the first (pre-selected) row is "Create page “…”" with your words as
  the title.
- "Add icon" and "Add cover" fill in at once, as in Notion, and clicking what appeared changes it.
  The icon follows the title when it says what the page is for (`suggestIcon`,
  `src/lib/suggest-icon.ts`: "Weekly meeting" gets 🗓️), otherwise a calm random one.
- Home renders in the viewer's own day (the `easel-tz` cookie): no greeting that pops in late,
  a line with the date and what's coming up this week, and Upcoming that keeps today's items
  all day.
- Sign-in sends someone with one workspace straight into it; a failed password keeps the
  username, focuses the password and opens "Trouble signing in?". A missing page in the
  workspace offers "Search pages" first.
- Undo is everywhere something is undoable, and it puts you back where you were: undoing
  "Move to Trash" on the page you were reading reopens it. A restored page's toast offers Open.
- Databases fill in what they can: a new row lands with the caret in its title (Enter on the
  last row adds the next one), starts with the values the view's filter needs so it doesn't
  vanish (`valuesForFilter`, `src/database/views/table/new-row.ts`), and joins the board
  column or gallery group it was added under. "Add a filter" and "Add sort" start on the
  likeliest property (`src/database/ui/suggest.ts`); a new view says what it picked ("Grouped
  by Status") with its name ready to type; a select picker highlights the closest option and
  gives a new one the least-used colour. A view filtered down to nothing names the filter and
  offers "Clear filter" (undoable).

- Writing: multi-line plain text pastes as one block per line, recognising bullets, numbers
  and to-dos and re-joining hard-wrapped prose (`src/editor/paste-lines.ts`); pasting notes
  into a new page's title keeps the first line as the title and puts the rest in the body; a
  link to one of the workspace's pages pastes as its mention (⌘Z or "URL" gives the link
  back); ticking a to-do cancels its reminder.
- Getting around: Back and Forward restore where you were on the page
  (`src/ui/app/scroll-memory.ts`); ⌘K shows matching recent pages before the server answers;
  Inbox items open on the exact comment or block; Home marks pages someone changed since you
  last looked ("Ada edited 2h ago"); Move to remembers your last destinations and every move
  can be undone; sidebar rows open while you hold a dragged page over them.
- Data: Date cells take "fri", "tomorrow" or "in 2 weeks" and show the day before you press
  Enter; a new property's type follows its name ("Due date" is a Date); the first `45%` or
  `$12` in a Number column sets its format (with Undo); a Text column whose values all fit
  another type offers it first; the person picker puts you and the column's regulars first.
- People: @-menus, the comment composer and Share rank the people you most likely mean
  (`rankPeople`, `src/lib/rank-people.ts`: thread, page, presence, shares, recent picks;
  you last); Share adds people from the keyboard with Undo; assigning someone in a person
  property and @-mentioning them in a page notify them after a short delay, and only if the
  assignment or mention is still there and they can open the page.
- Blocks by keyboard, as in Notion: Esc selects the block you're in (arrows move the
  selection, ⇧ extends it, Enter edits, Esc again leaves), ⌘/ opens its actions, ⌘⌥0–9
  (Ctrl+Shift+0–9 off a Mac) turns it into text, headings, a to-do, a list, a toggle, code or
  a page (`src/editor/block-marquee.ts`, `src/editor/turn-into.ts`). A simple table or a run of
  lines turns into a database with typed columns; an empty page offers the template its title
  asks for (`src/templates/suggest.ts`).
- Pasting or dropping a spreadsheet builds the table: the header row matches properties by
  name and new columns become typed properties, all undoable
  (`src/database/views/table/paste-columns.ts`); "Import CSV" merges into an existing
  database. Formulas and rollups come back with the edit instead of after the queue.
- Search keeps its query and filters in the URL, finds titles despite a typo or two under
  "Similar titles" (`src/server/search/fuzzy.ts`), and quietly indexes pages that were never
  indexed. ⌘K again steps through quick find's results.
- A page you can't open offers "Request access"; the request goes to the closest people who
  can approve it, who answer in place from the Inbox or Share.

Every drag in a database has a keyboard and single-pointer path (WCAG 2.5.7): board cards and
list rows pick up with Space and move with the arrows, timeline bars and calendar events move
with the arrows, and view tabs, columns, select options, dashboard widgets and row-page
sections have Move items in their menus. The table is one tab stop that keeps an active cell
(`aria-activedescendant`); Space opens the row and Shift+F10 its menu.

## Icons

Import UI icons from `@/ui/icons` (Lucide-style names, Phosphor glyphs underneath). Sizes 14,
15 and 16 all draw the glyph at its 16px design scale, hinted onto the pixel grid; line glyphs
are 1px on 1x screens and 1.5px on 2x screens. Any other size scales the glyph freely and smears
its edges on a 1x screen, so chrome uses 14 (small buttons, chips, row controls), 15 (menu rows)
or 16 (standalone buttons, the top bar and sidebar header) and nothing in between or just above. Icons inherit `currentColor`; don't tune
`strokeWidth` per call site. View layouts and property types render through
`<Icon name="view.*">` / `<Icon name="prop.*">` (see `src/database/ui/layout-meta.ts`); any
other `<Icon name>` is an icon someone picked and loads from Lucide. To add a Phosphor glyph,
reference `ph.<Name>_<weight>` in `src/ui/icons.tsx` and run
`pnpm exec tsx scripts/build-icons.ts`; otherwise add the name to the Lucide fallback block at
the bottom of that file.

## Menus and confirmations

Menus are 12px-radius panels with 4px padding and 30px rows (`src/ui/menu.tsx`,
`src/ui/context-menu.tsx`). A surface's "…" menu and its right-click menu are drawn from one list
of entries (`MenuEntries` / `ContextMenuEntries`), and both renderers support the same icons,
shortcuts, disabled states and sub-menus. Groups run navigate and copy, edit, view options, then
anything destructive last; `destructive` (or `danger: true` on an entry) turns the label and its
icon red. A menu never starts or ends on a divider or shows two in a row: `.easel-menu` hides the
stray ones, since menus are assembled from optional groups.

Anything that cannot be taken back asks first with `useConfirm()` (`src/ui/confirm.tsx`), never
the browser's `confirm()`: a compact, centred dialog whose title is the question ("Delete this
view?"), whose optional description is the consequence, and whose button carries the verb
("Delete view"). It resolves `true` or `false`, the confirming button has focus so Enter confirms
and Escape cancels, and the button is red unless `destructive: false`.

Controls that appear on row hover use `easel-hover-reveal` (the row carries Tailwind's `group`).
They also appear on keyboard focus inside the row, while their own menu is open, and always on
touch screens. Rows with a named group spell the same states out with Tailwind variants.

## Accessibility

Focus rings are 2px accent with a 1-2px offset; fields draw theirs with `--shadow-focus`, whose
solid inner ring alone clears 3:1. Rows that clip (sidebar tree links, nav rows) inset the ring
with `focus-visible:outline-offset-[-2px]` rather than replacing it. The shell's first tab stop is
a "Skip to content" link to `#easel-main`. Tables use `role="grid"`; the sidebar tree is plain
links and disclosure buttons (each toggle carries `aria-expanded` and the page's name, the open
page's link carries `aria-current="page"`); toasts are in a live region. `--text-primary` and `--text-secondary` meet 4.5:1 on
every surface in all three themes (including AMOLED `#000`). `--text-tertiary` is about 3:1 and is
for placeholders, hints and inactive icons only; never put information a user must read in it.
`--text-quaternary` is decorative (dividers, empty placeholders).

Text inputs are 14px but 16px on coarse pointers (`[@media(pointer:coarse)]:text-[16px]` on the
shared input classes), so iOS never zooms the page when a field takes focus.

A toast that offers an action or reports an error stays until it's dismissed (or pushed out by
newer ones; three at most), and hover or focus pauses the others, so there's always time to reach
Undo. ⌘Z / Ctrl+Z outside a text field runs the newest Undo, and the button shows the shortcut.

Overlays are real modals: the phone navigation drawer and quick find move focus inside when they
open, make the page behind inert and hand focus back to where it was (the drawer's opener; for
quick find, often the caret in a page title) when they close. Both have a visible close control
on touch screens.

`<Button loading>` shows a spinner, sets `aria-busy` and blocks clicks; use it for any button that
awaits a request. Tooltips are always dark (`--bg-tooltip`) in every theme, so their white text is deliberate.
Toasts sit on `--bg-primary` with `--text-primary` text, so they follow the theme like a popover.

## Sidebar preferences

What the sidebar shows is per user and lives in `users.prefs_json.sidebar`
(`src/lib/sidebar-prefs.ts` normalises it; `src/ui/app/sidebar-prefs.ts` is the hook). The
server copy rides along with the sidebar tree, so the first paint is already right, and
`localStorage` (`easel-sidebar-prefs`) caches it so changes apply instantly and across tabs;
the newer copy (`updatedAt`) wins. Saves go to `PATCH /api/me/prefs`, debounced 400ms.

- Layout: like Notion's. The workspace and account row sits at the top. Under it, the tabs are
  the person's sidebar layouts (`LayoutTabs` in `src/ui/app/sidebar-layouts.tsx`): the one in
  use opens out to its name when the row has room at the sidebar's width (the label column
  animates from `0fr` to `1fr`), and one pill slides behind the tabs to it, measured from the
  row's final shape so it moves with the opening label. + makes a layout (empty, opened for
  editing); right-click a tab to edit, duplicate or delete it (Home can't be deleted; Undo
  brings a deleted one back). Below the tabs, the layout's items in its own order: runs of
  shortcuts and single sections, with the shortcuts after the last section (Updates, Templates,
  Trash by default) at the foot of the list. Floating at the bottom are "New chat" (a fresh
  conversation with Easel Agent in the panel, or on its page when you are already there) and a
  round New page button whose right-click menu has the other "New" entries.
- Items: shortcuts are Search, Home, Chat (Easel Agent's page, when the agent is on), Calendar,
  Inbox, New page, New chat, New database, Updates, Templates, Trash, Settings and any page
  (`page:<id>`), plus "New …" for any database (`row:<databaseId>`: one click adds a blank row
  and opens it); sections are Recents, Favourites, Agents, Teamspaces, Shared, Private and any
  one teamspace (`teamspace:<id>`). Built-ins are always in a layout's list, shown or hidden;
  added pages, row shortcuts and teamspaces are there only while added (at most 30 per layout).
- Editing: "Edit layout" turns the list into the layout's editor (`LayoutEditor`): its icon and
  name (its icon is picked from the full icon set or an emoji, `LayoutIconButton`), its items
  as a sortable list (drag to reorder, x to remove), and searchable "Add
  shortcut" (Create, with "New row in a database"; Go to, with Page for any page) and "Add section" (Pages, with Teamspace for
  one teamspace; Chats) menus; Done ends it. A shortcut is added after the other shortcuts, a
  section after the other sections. Any section's right-click menu also has "Hide section".
  Settings > Sidebar lists the layouts (name, icon, duplicate, delete) and "Edit in sidebar"
  opens the editor there. Saves are brought forward once (`LAYOUT`): before 2 the top items go
  back to their default order, before 3 Updates, Templates, Trash and Settings move to the foot.
  Bases are not in the sidebar; they are in quick find and at `/w/<slug>/bases`.
- Behaviour: density, recent page count, page counts, indent guides, peek on hover, sections
  that start collapsed.
- Teamspaces: a personal order (drag a teamspace row) and a hidden list; both are per user.
  Shared teamspace options (colour, banner, landing page, pinned pages, page sort, nested pages,
  who can invite) live in `teamspaces.settings_json` (`src/lib/teamspace-settings.ts`).


## Onboarding

- **Starter page.** The first time a member opens a workspace, `ensureStarterPage`
  (`src/server/onboarding/starter.ts`, run once per request from the shell context in
  `src/server/tenancy/shell.ts`) gives them a private "Getting started" page built from
  `src/templates/getting-started.ts` (👋, peach cover, a check list of basics, a toggle of block
  examples, a "My first tasks" board). Only people who have never opened or created a page in
  that workspace get one; guests and admin inspection never do. The decision is stored in
  `users.prefs_json.onboarding.starter[workspaceId]` by a conditional write, so it is made once,
  two tabs cannot both create a page, and every later load costs one primary-key read. The page,
  its board and rows have no `last_edited_by` and leave no activity, so they never show as a
  teammate's edit. Home shows it as a "Start here" card while "Recently visited" is empty.
- **Checklist.** A 30px row above the workspace row at the bottom of the sidebar (and the phone
  drawer): a progress ring, "Get started" and "n of 5". Its popover lists five steps (find with
  ⌘K, add a block with /, create a page, give a page an icon, share), each ticked off
  automatically by `markOnboardingStep()` (`src/ui/onboarding/use-onboarding.ts`) when the
  person does it anywhere. A step done while the card is collapsed advances the ring over 300ms
  and names the step for 2s; the last one shows "You're all set" and leaves after 4s. "Hide
  getting started" sits in the popover's "…" menu, and "Show getting started" in the workspace
  menu brings it back. State lives in `users.prefs_json.onboarding` (`src/lib/onboarding.ts`),
  seeded with the sidebar tree, cached per user in `localStorage` and saved through
  `PATCH /api/me/prefs`, which only accepts `steps`, `dismissedAt` and `completedAt`.
- **Coach marks.** "Show me" (`src/ui/onboarding/coach-mark.tsx`) finds the control marked
  `data-tour="<step>"`, opening the starter page first for steps that need a page. It draws a
  2px accent ring with a 4px `--accent-bg` halo (one 600ms halo pulse, none under reduced
  motion) and a 280px card beside it. Nothing is dimmed: clicking the control does its normal
  job and closes the mark, while "Got it" or Escape closes it and returns focus to the
  checklist row (or the control, when the row is out of view).
- **Drawings.** The checklist, the coach marks, the all-set moment and the Home card use small
  drawings from `src/ui/onboarding/illustrations.tsx`, built from the landing page's sketch kit
  (`src/ui/marketing/sketch.tsx`). `SketchDefsOnce` defines the shared `mk-sketch` filter once
  per document outside the landing page.

## Focus

A dialog with no field of its own (keyboard shortcuts) focuses itself rather than ringing its close button. Closing any `DialogContent` returns focus to what opened it, and for a dialog opened from a menu item, to the menu's button. Closing a side panel puts focus back on the top-bar button that opens it.
