# Smart defaults

Places where Easel decides something for you, says so quietly, and lets one keystroke undo it.
All of it is deterministic: plain parsing and heuristics, no models.

## Quick add (database rows)

Typing a new row's title as a sentence fills its values too. It works in the table's new row
(on the first commit of a just-added row's title), and in the name field of a new board card,
list row and gallery card. Calendar, timeline and feed open a new page in the peek instead and
are not covered.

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
