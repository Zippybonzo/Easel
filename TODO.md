# TODO

Notion-fidelity pass. `[ ]` open, `[x]` done.

## 1. Persistence — done

- [x] `blocksToYDoc` emitted `blockContainer`s straight into the Y fragment, but BlockNote's
      `doc` node is `content: "blockGroup"`. Every hydrated document was therefore invalid and
      y-prosemirror threw `RangeError: Position N out of range` on the first sync, which is why
      no edit ever reached D1. Children are now wrapped in a `blockGroup`.
- [x] Table cells were `tableCell > text`; the schema is `tableCell > tableParagraph > inline*`.
- [x] `columnList` was wrapped in a `blockContainer`; it is a `blockGroupChild` in its own right
      and needs at least two `column` children.
- [x] `content: "none"` blocks (divider, image, embed, …) were given an empty text node.
- [x] `yDocToBlocks` dropped top-level `columnList` nodes.
- [x] The editor passed `initialContent` while collaboration was on, so the client seeded the
      same document the server was about to send. It now waits for the first sync.
- [x] `PageDocument.alarm()` woke after hibernation with `this.doc` null and `dirty` false, so
      `writeSnapshot` returned early. It rehydrates, and `dirty` survives hibernation.
- [x] `webSocketClose` called `removeAwarenessStates(…, ids.filter(() => false))`, a no-op.
- [x] `upsertSelectOption` wiped an option's name and group on any partial patch.
- [x] Regression test: `tests/unit/yjs-blocks.test.ts` validates the generated tree against
      BlockNote's real ProseMirror schema.

## 2. Block editor UI

- [x] Slash menu replaced with a Notion-accurate one: icons, groups, markdown hints, footer.
- [x] Icons for every slash item; `@` and `[` menus restyled to match.
- [x] shadcn variables mapped onto Easel tokens so BlockNote's own UI is styled.
- [x] Formatting toolbar, link toolbar, menus, table handles and file blocks themed to Notion.
- [x] Editor links no longer render in the browser's default blue.
- [x] Page links and databases the viewer cannot read degrade to a "Private page" /
      "You do not have access" state instead of failing.
- [x] Simple tables: row and column grips straddle the table's edge instead of covering cell
      text; their menus have icons, insert, header, colour, clear and delete, and leave the
      caret in the new row or column. The active cell is ringed, a cell range gets one outline,
      Tab from the last cell adds a row, and a table wider than the page fades on the side it
      scrolls towards. Merge cells is on the formatting toolbar.
- [x] Cell colours never showed: the default cell background outranked the colour rule.
- [x] The "+" and drag handle sit level with a block's first line; beside headings they were
      up to 14px off.
- [x] With text or cells selected, items in the handle menus' submenus (Color, Turn into)
      could not be clicked: BlockNote dismissed the formatting toolbar on the press and
      refocused the editor before the release.

## 3. Navigation — done

- [x] Internal links route in-app. BlockNote's link toolbar called `window.open(url, "_blank")`;
      internal URLs now go through the router, external ones still open a tab.

## 4. Page chrome — done

- [x] Top bar is sticky and floats transparently over the cover with a legibility scrim, going
      opaque on scroll.
- [x] Icon sits inline with the 40px title, with an "Add description" row above it.
      Adds `pages.description` (migration `0001_page_description`).
- [x] Cover repositioning is a drag on the image with a Cancel / Save position pair.

## 5. Drag and drop — done

- [x] Sidebar pages and databases drag between teamspaces, into Private, into another page to
      nest, and reorder within a list. Before / after / inside drop indicators.

## 6. Quick switcher — done

- [x] "Created by" and "In" were `onClick={() => {}}`. Both now open real pickers (workspace
      members, teamspaces) and show as removable pills; "+ Filter" adds type and last-edited
      filters; all five map onto parameters `searchPages` already supported.
- [x] The preview pane was hardcoded mock content — "Request overview", "Task 1/2/3",
      "PDF / Google Drive", a red `+` tile. It now fetches the selected page and shows its icon,
      title, path, last-edited time and a real content preview, and follows arrow-key selection.
- [x] Result groups were both labelled "Yesterday" regardless of date; they now bucket by
      last-edited time.
- [x] Placeholder said "Search or ask a question in WikiOasis..." with the workspace name
      hardcoded. Now uses the real workspace name, and drops the AI-flavoured wording.
- [x] Keyboard hints in the footer are real: Enter opens, Cmd+Enter opens in a new tab.

## 7. Databases

- [x] Status options: add per group, drag to reorder within and across groups, rename, recolor,
      delete, and define custom groups beyond To-do / In progress / Complete.
- [x] `+` in the sidebar now offers Page or Database.
- [x] Menus take `collisionPadding` and an available-height cap, so they stop rendering
      off screen.
- [ ] Confirm what "doesn't use full width" refers to — the view menu, or the database surface.

## 8. Cascade layers — the cause of "styling feels off"

- [x] `globals.css` declared its base resets **unlayered**, while every Tailwind utility sits in
      `@layer utilities`. Unlayered rules beat layered ones regardless of specificity, so
      `button { background: none; border: none; padding: 0; color: inherit }` was overriding
      `bg-[var(--accent)]`, `text-white`, `px-*` and `border-*` on every button, and
      `textarea { font: inherit }` was overriding `text-[40px]`/`font-bold` on the page title.
      That is why the "New" button was not blue and the title was not 40px. The resets now live
      in `@layer base`.

## 9. Notion polish

- [x] Motion foundation: exit animations on every popper, Notion easing, focus-visible rings
      (previously killed globally with `!important`), Notion scrollbar.
- [x] Primitives: menu, context menu, popover, dialog, tooltip, toast, button, inputs.
- [x] Sidebar: resize saved a stale width; now pointer-captured with a cursor lock,
      double-click to reset, keyboard resize, chevron-replaces-icon hover, animated collapse,
      Favorites section.
- [x] Table view: sticky title column, row hover "Open" button, pointer-captured column resize
      with a visible guide, sticky "New" row.
- [x] Page hover actions ("Add icon", "Add cover", …) are their own control rather than the
      generic Button, so they size and space correctly.
- [x] Sidebar rows are `draggable`, which in Safari swallows clicks on nested buttons; the
      chevron, options menu and `+` menu now opt out via `data-no-drag`.
- [x] Topbar: share icon beside "Share", a copy-link button, and 28px icon buttons with a
      rounded-square hover, evenly spaced.
- [x] Database toolbar: view tabs as pills, 28px icon buttons with rounded-square hover, and the
      blue split "New" button with its template chevron.
- [x] Templates: "New template" creates one and opens it to fill in; each template has edit,
      duplicate and delete. `RowPeek` now loads pages that are not in the current row set
      (templates were rendering blank), and its prev/next buttons actually navigate — they were
      wired to `rows[index - 1] && store.setViewId === undefined`, which did nothing.
- [x] Board: sticky column headers, hover-revealed controls, column backgrounds, drag tilt, and
      an inline "Add a group" field replacing a browser `prompt()`.
- [x] Gallery, list: card and row polish, shared empty states.
- [x] Calendar: today highlight, styled controls, draggable events, real empty state.
- [x] Chart: styled settings trigger, richer tooltip, real empty state.
- [x] Panels, share dialog, settings dialog, trash / inbox / search-results: consistent rows,
      icon buttons, focus rings and a shared `EmptyState`.
- [x] Custom date picker (`src/ui/date-picker.tsx`) replacing native `<input type="date">`.
      The native input fires on every keystroke, so each digit of a year was committed and
      reformatted — typing a four digit year was impossible. It now commits on blur/Enter only,
      parses several formats, and round-trips in UTC to match `formatDateValue`.
      Covered by `tests/unit/date-picker.test.ts`.
- [x] Timeline: name column shown by default, bar labels pin to the left edge while scrolling,
      zoom in/out buttons with a visible level, and a calendar to jump to a date.
- [x] Forms builder: `/` did nothing at all — `BlockNoteView` was passed `slashMenu={false}`
      with no `SuggestionMenuController` to replace it. It now uses the same Notion menu as the
      page editor, with a forms-specific item list: a new Question, every existing property you
      can ask about, and the block types the builder schema actually supports.
- [x] Data sources: a database holds several sources, each view picks one, and existing
      databases can be linked in. Views gained `container_id`; see docs/data-model.md.
- [x] "Add a new view" and the view settings Layout panel are a Notion-style icon grid. View
      settings is one panel with Layout, Property visibility, Filter, Sort, Group, Data source,
      Lock view, and per-layout options that were stored but had no UI: vertical lines, page
      icons, wrap all content, open pages in, load limit, card preview, card size, fit image,
      color columns, calendar and timeline date properties.
- [x] Inline databases show their title (with a "Show database title" toggle); linked views
      show it with an arrow linking to the source.
- [x] Database templates gallery, the "Get started with" bar on empty pages, and the sidebar's
      "+ Database" opening the gallery.
- [x] Dashboard layout: a view of chart, number and embedded-view widgets in rows of up to
      four, with drag to rearrange, resizable widths, per-widget source, filter, sort and group,
      and aggregates computed server-side over the whole filtered set (`/widgets` endpoint).
- [ ] Row drag-to-reorder in the table view. `movePage` would do it, but it requires "full"
      permission, and reordering rows should only need "edit" — needs a decision before wiring.

## 10. Notion polish, round two

- [x] UI icons are Phosphor glyphs plus a few originals, drawn on the pixel grid at the sizes the
      UI uses (`src/ui/icons.tsx`, `scripts/build-icons.ts`). Lucide stroke icons scaled to
      14–16px rendered with half-pixel edges and read as blurry. Page icons people pick stay Lucide.
- [x] Database templates have optional features and a Customize step with a live preview; 19
      templates with realistic sample rows, view icons, "me" filters and formulas.
- [x] Drag a rectangle to select rows (table, board, gallery, list, and inline databases inside
      a page), shift/cmd selection, and a Notion-style bulk bar over the view tabs.
- [x] View tabs restyled, view icons, a view menu (Rename, Display as, Edit view, Source, Copy
      link, Add to sidebar, Duplicate, Delete, Manage in Calendar), database search over option
      names and people with highlighted matches, and linked views created from a data source picker
      or a pasted view link.
- [x] Dashboard layout of chart, number and mini-view widgets.
- [x] Page history opens past versions in a full-screen viewer with highlighted changes. The
      old "View" link pointed at `?version=`, which nothing read.
- [x] Notion's block catalogue: 2–5 columns, PDF, Mermaid, `:` emoji, link previews, generic
      sandboxed https embeds and 29 named embeds; toggle lists now collapse (BlockNote 0.39 shipped
      them without a toggle).
- [x] Page themes and accent/heading/spacing/title options; Notion colour menus for every block;
      callouts hold nested blocks; Student hub and Team home page templates.
- [x] Customize page panel (page "…" menu and the "Customize" hover action): header presets
      (Classic, Centered, Compact, Banner, Minimal), cover height / fade / hide, icon size /
      position / shape, title size / weight / alignment, description position, page width
      (narrow to full) and content alignment; reorderable page sections (verification,
      backlinks, comments, table of contents as a floating rail or inline, sub-pages, created
      and edited byline, and row properties in the page or a side panel); background tint,
      heading / callout / divider / link styles, text size and line height. Live preview,
      reset, apply to sub-pages or a whole database, and an admin "default for new pages".
- [ ] Row page layout is stored per row; Notion keeps one layout per database. "Apply to every
      page in this database" copies it, but new rows still start plain. Pinned properties under
      the title are not built yet.
- [x] Right-click menus across the app, sharing their entries with each "…" menu.
- [x] Motion pass: menus, dialogs, tooltips, toasts, sidebar collapse and hover peek, tree and
      toggle expansion, peeks and panels, view switches. Off under reduced motion.
- [x] Worker resource pass: idle editor tabs no longer wake the page Durable Object, snapshots
      wait for a pause in typing, a shared isolate cache, fewer duplicate D1 reads, prefetch on
      intent, no middleware on `/api/*`, KaTeX loaded on demand.
- [ ] Creating a database from a template takes 4–7s locally: every row and property is its own
      write. Batch them.
- [ ] Published pages with inline databases fall back to plain text; public pages have no
      workspace context for the database view.
- [ ] Undo after deleting rows uses page restore, which needs "full" permission.
- [ ] Inbox items can't be archived yet (needs a column and migration).
- [ ] Template databases show an extra "Table" tab next to their main view.
- [ ] Version history shows database row properties only as saved data, not in the viewer.
- [ ] `tests/do/page-document.test.ts` "keeps content that only existed in page_documents"
      failed once under heavy machine load; it is timing-sensitive with the 2s snapshot debounce.

## 11. Database polish (UX audit follow-up)

- [x] View switches are instant when warm: each view's last rows are cached for the session,
      siblings are prefetched on idle and on tab hover, and layout code is preloaded, so there is
      no blank frame and no skeleton. A cold view keeps the previous one on screen (dimmed after
      150ms); only a cold first load shows the wireframe, which now fades out in 150ms and no
      longer trails below a short table. Revisiting a database paints from cache, then revalidates.
- [x] The open view is in the URL (`?v=`, or the `/v/<id>` segment on view links): back and
      forward step through views, reload keeps it, and "Copy link to view" gives the same URL.
      Inline and linked databases leave the host page's URL alone.
- [x] Select, status, date, person, relation, files and place cells open on the first click;
      clicking a row title's text edits it in place with the caret where you clicked and no shift.
- [x] Dates follow the viewer's locale by default (format, 12/24 hour clock, date input order,
      first day of the week in the picker). Explicitly chosen formats are kept.
- [x] New board, gallery, list, calendar, timeline and map views show the title only.
- [x] Filter opens on a property list; a new rule starts blank and narrows nothing (and does not
      re-query) until it has a value; the chip row animates; toolbar popovers stay in the column.
- [x] Board: the column under a dragged card tints, the far edge fades when more columns are
      past it, empty columns are no taller than their New row. Calendar month rows share one
      height and fit a phone. Chart draws from cache with a chart-shaped skeleton, no redundant
      legend, wider bars. Timeline bars are visible in dark mode. Peek titles are editable.
- [x] Phone: the table drops its hover gutter, and view tabs fold into one chip naming the view.
- [x] Form view: the grey block was dev route compile latency (about 35s per recompile); the
      builder now shows a form-shaped skeleton and an error with Try again instead of waiting
      forever, and the form view hides the row toolbar.
- [ ] Calendar and timeline views are not prefetched (their rows depend on the visible window),
      so the first switch to one keeps the previous view up until its rows arrive.
- [ ] Adding a property appends it to every view's visible list (`src/server/db/queries/
      properties.ts`), so it also appears on board and gallery cards; Notion hides it there.
- [ ] The workspace "Start week on" setting defaults to Monday, so calendars do not follow the
      locale; consider an "Automatic" option. The date picker already follows the locale.
- [ ] Column header menu: group rarely used entries (duplicate with values, fill and set for
      every row) under "More".

## 12. Refinement pass and base queries

- [x] One audit of every surface in light, dark and at phone width, then a file-by-file pass:
      shell, workspace screens, editor and blocks, databases and their views, bases, settings,
      admin, auth, forms, panels and pickers. Conventions are in `docs/ui-tokens.md`.
- [x] Colour emoji drawn as icons were washed out by the alpha of the text around them
      (`--emoji-ink`). Nested list items no longer draw BlockNote's guide line.
- [x] The browser's `confirm()` is gone: `useConfirm()` (`src/ui/confirm.tsx`) asks everywhere.
- [x] Workspace screens share `Screen` / `ScreenHeader`; Updates folds repeated activity into
      one line; Recents no longer lights a third sidebar row for the page you are on.
- [x] The page "…" menu is regrouped and no longer has two entries called "Customize page".
- [x] Hover-only row controls are reachable by keyboard and touch (`easel-hover-reveal`);
      icon-only buttons have labels and tooltips; chrome icons sit on the hinted 14/15/16px sizes.
- [x] Bases have **Query**: match two tables, find records (including "no match" and "several
      matches"), and fill fields from the match, with a preview, progress and undo
      (`docs/bases.md`, "Queries").
- [ ] Base queries: saving a query on the server, running one from an automation, matching
      across bases, and matching multi-value fields value by value.
- [ ] `pnpm preview` / `pnpm deploy` stop at OpenNext's support check for Next 15 unless
      `--dangerouslyUseUnsupportedNextVersion` is passed; move to a supported Next release.
- [ ] `BarButton` in the editor still uses a native `title`; the formatting toolbar draws every
      icon at 16px, including the turn-into chevron (`notion.css`).

## Notes

- The repo had no `drizzle/meta/0000_snapshot.json`, so `db:generate` could not diff and emitted
  a full re-create. `0001_page_description.sql` was replaced with the correct `ALTER TABLE`, and
  `0001_snapshot.json` now describes the whole schema so future generates diff properly.
- AI is optional and goes through OpenRouter only (`pnpm audit:ai` enforces the boundary; see docs/ai.md).
