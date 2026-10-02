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

## Notes

- The repo had no `drizzle/meta/0000_snapshot.json`, so `db:generate` could not diff and emitted
  a full re-create. `0001_page_description.sql` was replaced with the correct `ALTER TABLE`, and
  `0001_snapshot.json` now describes the whole schema so future generates diff properly.
- No AI features (`pnpm audit:no-ai` enforces it). No comments in source.
