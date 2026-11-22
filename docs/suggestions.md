# Suggestions

Anyone who can edit, and anyone who can comment where the page allows it, can switch a page,
database or base into **Suggesting**: what they change is kept as suggestions, and someone who
can edit accepts or rejects each one. It works like suggesting in a shared document, for every
kind of content: a page's blocks, a database's rows and a base's records.

## Modes

The mode is picked from the page's ••• menu (*Mode*): **Editing** (change it directly),
**Suggesting** and **Viewing** (read without changing). While Suggesting, a small badge in the
topbar says so and leaves it in one click. Someone who can only comment starts in Suggesting.
The choice is remembered per page in the browser (`src/suggestions/client.ts`), and a database
inside a page follows the page's mode. Shortcuts: ⌘⌥⇧Z, ⌘⌥⇧X, ⌘⌥⇧C.

*Commenters can suggest edits* (Share menu) is on unless someone with full access turns it
off. It lives in the page's `page_settings_json.commenterSuggestions`; a database row follows
its database. Editors can always suggest; only editors (edit or full on the thing changed) can
accept or reject. The author of a suggestion can always withdraw it.

Suggesting is also how someone works with a protected row or record (restricted with "Others
can only view", see docs/permissions.md): they can't change it, but they can suggest.

## Storage

One table, `suggestions` (`drizzle/0029_restrictions_suggestions.sql`):

| Column | |
|---|---|
| `page_id` | where it is reviewed: the page, the database (for rows), the base (for records) |
| `target` | `block`, `row` or `record` |
| `op` | blocks: `replace`, `insert`, `delete`; rows and records: `update` (one cell), `create`, `delete` |
| `target_id`, `table_id`, `field_id` | the block, row or record, and for a record its table, for an update its field |
| `anchor_id`, `placement` | where inserted blocks go: `after`, `before` or as the first `child` of the anchor |
| `before_json`, `after_json` | what was there and what is proposed (blocks as BlockNote JSON, values as stored) |
| `item_key` | one open suggestion per author and thing: suggesting again on it updates it |
| `status` | `open`, `accepted`, `rejected`, `withdrawn` |

API: `GET /api/pages/:id/suggestions` (open suggestions the viewer may see, their rights, the
setting, and their own recently settled ids), `PUT /api/pages/:id/suggestions/blocks` (all of the
viewer's block suggestions on a page), `POST /api/pages/:id/suggestions` (a row or record
change), `POST /api/suggestions/:id` (`accept` or `reject`), `PATCH /api/pages/:id/suggestions/settings`.
A change is announced to the page's socket (`suggestions_changed`) and, for databases and bases,
to the room (`suggestions-changed`), and everyone with it open refetches.

## Pages

The live document is a Yjs document in the page's Durable Object, which drops updates from
anyone who can't edit. Suggesting doesn't fight that: the editor is rebuilt on a **local fork**
of the document (`src/editor/suggest/session.ts`). Everyone else's edits keep flowing into the
fork, where Yjs merges them with yours; nothing flows back. You type in the real editor, with the
slash menu, formatting, pasting and AI writing, and the difference between the fork and the live
document, block by block (`diffBlocks`, by block id), is your set of suggestions, saved a moment
after you stop typing. Undoing a change back to how it was withdraws its suggestion.

While you suggest, your changes are drawn as you make them: words you add washed green, words
you take out struck through in place, blocks you add washed, blocks you remove left as a ghost
you can **Keep**. Everyone else sees each suggestion where it would land, and nothing more until
they reach for it: a rewrite of a block's words in the block itself (`wordDiff`, at word level),
a removed block struck through, added blocks (or a whole-block rewrite's new version) washed
green under their neighbour. Hovering any of it, or tapping it, opens a card like a comment's:
who suggested it, when, and Accept and Reject. A review bar at the foot of the page walks
through them, with Accept all and Reject all.

Suggestions are saved 0.4s after you stop typing and announced to everyone on the page, so
people watching see a suggestion take shape as it is written.

Accepting checks the suggestion is still current (the block still says what it was suggested
against), records the decision on the server first, then applies the change through the editor
(synced, undoable, refused on a locked page). When one of your suggestions is settled, your fork
is started afresh from the live page with your remaining suggestions put back, so a change
can't arrive twice.

## Databases and bases

In Suggesting mode the database store (`src/database/store.ts`) and the base's record actions
(`src/bases/ui/mutations.ts`) send writes to suggestions instead: a cell edit, a paste, a card
dragged to another column, a new row or record, a removal. For someone who can only comment,
the table's cells (and a base's grid) take edits while its structure, views and row order stay
locked. A cell with a suggestion waiting gets a hairline ring and a chip with the suggester's
avatar, which opens the current and proposed values to accept or reject; while you suggest,
your own value shows in the cell, washed green. The toolbar's suggestions button lists every
open suggestion (new and removed rows included) with Accept all and Reject all. Accepting a
row or record change writes it on the server as the person accepting, through the same paths a
direct edit takes (relations checked, automations run, live updates published).

Not yet: suggesting on a row page's own property list, in a database's board, gallery and other
layouts for someone who can only comment (editors can suggest from any layout), or a page title.
