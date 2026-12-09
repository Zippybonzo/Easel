# Smart defaults

Places where Easel decides something for you, says so quietly, and lets one keystroke undo it.
All of it is deterministic: plain parsing and heuristics, no models.

## Quick add (database rows)

Typing a new row's title as a sentence fills its values too. It works in the table's new row
(on the first commit of a just-added row's title), and in the name field of a new board card,
list row and gallery card. Calendar ("+" on a day), timeline ("New") and feed open the new page
in the peek; there the peek's title reads quick add while the page is still untitled, and a date
goes into the date property the calendar or timeline lays pages out by.

While typing, what was recognised shows as small chips under the field ("Due Fri 3 PM",
"Assignee Ada", "Priority High"). On commit the title and the values are saved in one request,
laid over the values the view already gave the row (a filter's or a group's): single values
are replaced, people and tags are added.

Undo is always one key: × on a chip or Backspace right after its words keeps those words in
the title; Escape (the first press, while chips show) keeps the whole title as typed for as
long as that field is open. A paste of several lines is never read.

What is recognised (`src/database/quick-add/parse.ts`, tested in `tests/unit/quick-add.test.ts`):

- `@name` anywhere: a workspace member by full name, first name, or the start of a name
  (2+ letters), ranked as the person pickers rank; `@me` is you. Into the first person property.
- `!option` and `#option` anywhere: an existing option of a select/status (`!`, priority-like
  properties first) or multi-select (`#` first), exact name, case-insensitive.
- `Property option` or `Property: option` at the end, both names exact ("priority high").
- One date at the end, with an optional time and lead-in (due, by, on, at, for, from, before,
  until): "tomorrow", "fri 3pm", "next tuesday", "in 2 weeks", "dec 3", "3/12/2026", "at 9",
  "3pm". Into the view's date property (calendar/timeline), else the first date property.
  Stored the way the date cell stores it.

Never recognised: bare names ("Call Mark"), bare option words ("Mark as done"), dates that are
not at the end ("Friday report"), a lone month ("May budget review"), the shorthands
"now"/"tom"/"tod", "sun"/"sat"/"wed" without a lead-in or time, half weekdays ("frida"),
"next month"/"next year" without "due"/"by", anything that would leave the title empty, and
anything for a property or option that does not exist (nothing is ever created).

The field's placeholder says "Try “tomorrow” or “@name”" the first three times (per browser)
in a database with a date or person property, and never again once quick add has been used.

## Suggested next view

The view tab strip may end with one dashed ghost tab for a view the database is ready for and
does not have: a Board by status, a Calendar of a date that has values, "Mine" (a table of the
pages where you are in a person property), a Board by a select, a Timeline from a start/end pair
or from dates with ranges, in that order (`suggestNextView` in `src/database/ui/suggest.ts`).
Clicking it creates the view through the same path as "Add a view", sets the property it was
about, and opens the usual name popover with its note ("Grouped by Status"). × dismisses that
suggestion for that database for good (kept in this browser's localStorage, per user). After an
accept or a dismissal nothing more is offered until the database is opened again. Only for
people who can add views, never in locked views, linked views or read-only (public) pages, and
only when it fits beside the tabs without pushing one into "more".

## Naming a database's only view

While a database has a single view and that view still has its layout's name ("Table",
"Board"), the name follows what the view shows once it is grouped or narrowed: "By Status",
"Mine" (filtered to you), "Done" (one status or select option), "Approved" (a ticked checkbox).
The name it gave is kept in the view's `options.autoName`; as long as the view still has that
name it keeps following (and goes back to "Table" when the grouping or filter goes). The
moment someone types a name of their own, it is never changed again. `autoViewName` in
`src/database/ui/suggest.ts`, applied in `src/database/ui/view-tabs.tsx`; only for people who
can edit views, never for locked or linked views.

## Home: what you came for

Home (`app/(workspace)/w/[slug]/page.tsx`) decides its own layout from what is waiting. No
settings. Rules live as pure functions in `src/ui/app/home/rank.ts` (tested in
`tests/unit/home-rank.test.ts`); the reads are in `src/server/db/queries/home.ts` (tested in
`tests/unit/home-queries.test.ts`). Every read is scoped to the workspace and passes the
viewer's permission check before a title is shown.

**Needs you** comes first, and is absent when empty. It holds:

- *Access*: a pending request for a page the viewer holds Full access on (its newest
  notification, unread or read within 7 days; answered or no-longer-yours requests drop out),
  and unread requests to join a teamspace from someone not in it yet. Page requests get the
  same Approve / Deny (with role and Undo) as Inbox.
- *Due*: a database row with the viewer in any person property, whose date (the end, for a
  range) is today in the viewer's zone or was in the last 14 days. Rows whose status is in the
  Complete group, or with a ticked checkbox named Done / Complete / Completed / Finished, and
  template rows, are left out. Overdue rows are the only red text on Home.
- *Mentions and replies*: unread `mention` and `comment_reply` notifications, one row per page
  (names and counts merged), opening the exact comment or block. "Mark read" (with Undo) clears
  them in place; opening the row reads them too.
- *Reminders*: unread `date_reminder` notifications, and the viewer's inline reminders still to
  come later today.

Other notification kinds stay in Inbox only. Six rows at most: each non-empty group gets a slot
first, the rest go in the order above; "Show all" opens Inbox.

**Jump back in** replaces pure recency. The 60 pages visited most recently are scored:

    score = Σ over distinct visit days in the last 30 of 0.5^(age in days / 7)
          + 2 × 0.5^(hours since the last visit / 12)
          + 0.8 × (visits on today's weekday 1–4 weeks back, counted only when there are 2+)

Days are UTC days on both sides (as `page_viewer_daily` records them), so the weekday match
holds in any zone. The page visited last is never below the third card. A card lifted by the
weekday habit says so ("Most Mondays") unless someone edited it since you looked, which still
wins the footer. With page analytics off, the score falls back to the last visit alone.

**Section order**: Needs you; then Jump back in (or, with nothing to jump back into, one "Start
here" block: the member's Getting started page and New page / template / import); then Upcoming
and Edited by teammates, with teammates' edits to pages you know first; Favorites last. Upcoming
moves to the top when something is on today and nothing needs you. Rows already under Needs you
are not repeated under Upcoming. Empty sections are not shown.

## Fewer questions

Every confirmation in the app was sorted into one of three kinds, and the same kind of action
behaves the same way everywhere (the full inventory is in the questions lane's notes):

- **Done at once, with Undo.** When the server can put things back exactly, there is no
  question: the action happens, a toast says what happened, and Undo (the button, or Ctrl+Z / ⌘Z
  outside a text field) restores it. `useUndoable()` / `offerUndo()` in `src/ui/undo.ts`.
  Deleting a comment or a thread (comments are soft-deleted; `POST /api/comments/:id/restore`
  brings back exactly what that delete stamped, within a day, for the author or someone with
  Full access), archiving a teamspace (from its settings or Settings > Teamspaces;
  Undo also puts it back among the defaults), and leaving an open teamspace whose default role
  is the role you hold (Undo rejoins you as exactly that).
- **Kept, but effortless.** Hard deletes with no way back, lossy changes and anything touching
  other pages: deleting a view, an option or group that rows use, an automation or saved
  operation, a lossy type change, deleting a database template, removing all of a
  dashboard's widgets, resetting a row layout (all three could be undone the same way, but are
  not yet), unsyncing a block, discarding an
  unsaved draft, leaving a
  teamspace you could not rejoin as before (it says what coming back takes). `useConfirm()`
  focuses the confirming button, so Enter does it and Esc cancels; titles name the thing and
  buttons say the verb ("Remove data source", not "Remove").
- **Kept as is.** Permanent deletes and anything that affects other people: Trash's delete
  forever, removing members or guests, revoking tokens or links, rolling secrets, unpublishing,
  disconnecting integrations, deleting a teamspace, and every admin console action (whose dialog
  now focuses the reason field, or the confirming button, so the keyboard works there too).

**Naming instead of asking.** A new teamspace gets its icon from its name when a word says what
it is ("Design" → 🎨, `iconFromWords` in `src/lib/suggest-icon.ts`), shown live in the icon
button; picking or removing an icon wins. Duplicates were already "Name (copy)".

**A leading emoji becomes the icon.** A page with no icon whose title starts with an emoji and a
word ("🚀 Launch plan") moves the emoji to the icon and drops it from the title, once per visit,
when the title is committed (on blur, or a save while the field is out of focus). A toast says
"Moved 🚀 to the page icon" with Undo, which restores the title and clears the icon
(`src/lib/leading-emoji.ts`, `commitLeadingEmoji` in `src/ui/app/page-view.tsx`).

**New database** is one answer everywhere: a blank table, made at once and opened (sidebar,
"+", page menus; Quick Find already did, without the toast). A toast offers "Use a template" for 8 seconds; picking one creates
the template in the same place and moves the blank table to Trash, but only while it is still
untouched (no rows, still "Untitled").

**Remembered choices** (this browser, per person, `src/lib/last-choice.ts`):

- Sharing with someone gives the role you last gave anyone, never more than Can edit (Full
  access is always chosen on purpose); the toast says which ("Shared with Ada · Can view").
  Still one explicit click per share: only the preselection is remembered.
- Inviting a guest preselects the role you last invited a guest with.
- Export marks the format you used last ("Last used") without reordering the menu.
- Move to, before typing: where you last moved things, then "Nearby" (the page open now, its
  parent and its teamspace; for the page being moved, the page above its parent and its
  teamspace), then "Visited often" (Home's frecency, pages you can edit), then every teamspace
  and Private. Never the page's current place, the page itself or anything inside it, or a
  database row (`movePlaces` in `src/server/db/queries/move-places.ts`).

**Date and time follow the person.** Settings > Preferences > Date and time has Time zone, Start
of week, Clock and Date order, each defaulting to "Automatic · …", which shows what the browser
resolves it to. Choices are stored in `users.prefs_json.format`; a missing field is Automatic.
The browser reports its zone and locale once, in the `easel-tz` and `easel-locale` cookies
(written by `FormatProvider` when they change); the server resolves the same rules from those
(`viewerFormat` in `src/server/user-format.ts`, `resolveFormat` in `src/lib/personal-format.ts`)
so Home, Updates and the first client render agree, with no flash. A first visit renders with
UTC and the workspace's week, and corrects itself once. On the client the resolved format is put
in force before anything renders (`setActiveFormat`, browser only, never on the server where
the module is shared by requests), and `viewerTimezone()`, `localeUses12Hour()`,
`localeDateOrder()` and `localeWeekStart()` follow it whenever they are called without an
explicit locale. Calendars, the timeline and date pickers start the week on it (the workspace's
"Start week on" still decides "this week" in filters and exports). A chosen date order also
writes "default" dates that way ("14 Nov 2026", "Nov 14, 2026", "2026-11-14"); Automatic keeps
the locale's own wording. The Discord digest's hour follows the same zone.

## Pages that tidy themselves

**No "Untitled" litter.** A page made with "+" and left without being used is discarded when its
creator leaves it: no toast, no dialog, it is simply not in the sidebar afterwards. The rule
(`untouchedVerdict` in `src/lib/untouched-page.ts`) is checked entirely on the server
(`discardUntouchedPage` in `src/server/db/queries/discard.ts`, `POST /api/pages/:id/discard`);
the client only says "I left this page":

- the requester created it, less than a day ago (a sitting, with room for a tab left open
  overnight; an empty page kept longer than that is a placeholder someone meant to keep);
- it is a plain page: not a database, a database row, a base or a template;
- no title, description, icon or cover (white space and invisible marks are not words), not
  locked, and nothing in its history but being created (a title typed and cleared again counts
  as used, so does a move);
- the body is blank and always was: the stored snapshot is blank, and the page's Durable Object
  confirms the live document is blank, that no snapshot ever held anything (`hadContent`) and
  that no file was ever placed on it. If the Durable Object cannot be reached the answer is no;
- no sub-pages (in any state), comments, versions, attached files, reminders, relations, links
  or mentions from other pages, favourites, direct shares, invite links, access requests, and
  not published;
- nobody but the creator ever opened it (`page_visits`, `page_viewer_daily`), and nobody else
  has it open now.

The Durable Object closes the body to writes in the same turn as its yes, and the discard is one
conditional `UPDATE` that repeats every D1 condition and pins the body row as read, so a title,
comment or snapshot that lands in between turns it into a no (and the body is reopened).

What it does: the row is marked archived with `deleted_permanently_at` set, which every list
already treats as gone, Trash included, so Trash never fills with litter. Its "created" activity
and its visits are removed too. The row itself is purged with the rest of Trash after 30 days,
which lets a back button or an old link land on its parent page (or Home) instead of an error,
and keeps a quiet way back if the rule were ever wrong. A title, description, icon or cover
saved after the discard (typed in another tab in the same instant) brings the page back with
it: the save always wins.

When it asks (`src/ui/app/discard-on-leave.ts`): leaving within the app, after the title and
description savers have flushed. A page whose title, description, icon, cover or body was
touched during the visit is never sent, even if cleared again. Closing the tab only notes the
page in localStorage, because a reload looks the same from inside the page; the page coming
back clears the note, and otherwise another open tab (after a few seconds) or the next visit to
the app sends it.

**Untitled pages are named by their first line.** Wherever pages are listed, a page with content
and no title shows its first line, muted, instead of "Untitled" ("Untitled" itself is muted too):
sidebar, Recents, Favorites, breadcrumbs, the tab title, Home (Jump back in, Needs you, Upcoming,
Edited by teammates, Favorites), the teamspace home, page mentions, linked-page blocks and the
breadcrumb block, sub-pages, backlinks, Updates and Trash. The stored title stays empty until
someone types one. The line is `pages.first_line` (migration 0022), written by the page Durable
Object with every snapshot (`firstLineOf` in `src/lib/page-title.ts`: the first block with words,
links and mentions as their words, a table's first filled row, else a caption or file name) and
read in the same queries as the title, so it costs nothing extra. Every surface goes through
`pageTitle()` or `<PageTitle>` (`src/ui/page-title.tsx`), which clips it to one line at a word
boundary. While a page is being typed into, the sidebar, breadcrumbs and tab title follow its
first line live (`easel:page-first-line`). Database rows keep their own names.

## Contents that appears by itself

The floating contents (table of contents rail) shows by itself on a page that wants it: at least
four headings on a page more than two screens tall (`wantsContents` in
`src/lib/contents-rail.ts`). Once shown it stays down to three headings and about one and a half
screens, so it does not blink while someone edits near the line. It sits in the right gutter,
outside the text column, so nothing moves when it appears, and only where the gutter has room
for it (never on a phone). "Hide on this page" at the foot of its list turns it off for that page
(`tocAutoOff` in the page style), with Undo; switching Table of contents off in Customize does
the same, and switching it on keeps it on whatever the page's length.

## Tables pasted onto an empty page

Pasting a spreadsheet range, TSV or CSV onto an empty page, or dropping a `.csv`/`.tsv` file on
it, puts the rows in as a table and offers "Make this a database" as what Enter does ("Keep as
table" and "Keep as text" are an arrow key away; Escape or typing on keeps the table). The
database is made by the same path as Turn into > Database, so property types come from the values
and its toast has Undo. Tabs are trusted from two rows; CSV text needs three rows that split into
the same number of short cells, so prose with commas stays prose (`gridFromText` in
`src/editor/paste-table.ts`). A dropped file names the database. More than 200 rows or 30
columns is more than one draft takes: a range like that pastes as before, and a file like that
is attached as a file.

## Properties that show in full

A database property's values use as many lines as they need without anyone setting it up.

- **Lines** (the property's menu, in the table header or beside it on a page): *Automatic*,
  *Multiple lines* or *One line*. Automatic, the default, keeps short values on one line and
  lets a long value (over 60 characters) or one with a line break take more lines on the page
  and in the side peek. Multiple lines does that for every value, and also wraps the property's
  column in every table view unless that view has said otherwise ("Wrap text" on the column, or
  "Wrap all columns"). One line keeps it cut off everywhere. Applies to title, text, URL, email,
  phone, formula and rollup properties; chips, people and files already wrap on pages. Rules:
  `src/database/lines.ts`.
- **Show in full** (beside "Add a property" on a page and in the side peek): shows every
  property in full at once, whatever its Lines setting. A reading preference, so it is per person
  and per database, kept in the browser, and shared by the page and the peek
  (`src/database/ui/show-in-full.ts`).

## New row's template

The New button makes a row from the template this person last used in that database, so the
next plain click repeats it without asking. An explicit default template (set on the template
in the New menu) always wins over that memory. Picking a template from the New menu remembers
it; picking "Blank row" there remembers a blank, so New stops suggesting a template. A
remembered template that has since been deleted is ignored and New makes a blank row. When New
uses a remembered template, a toast says "New from <name>" with "Use blank" to switch the
memory to blank for the next click; nothing already made is changed. The choice is kept in this
browser (per person and database, `db-template:<databaseId>` in `src/lib/last-choice.ts`), and
the pick itself is `templateForNewRow` in `src/database/ui/toolbar.tsx` (tested in
`tests/unit/database-new-row-template.test.ts`).
