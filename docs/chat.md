# Easel Chat

Channels, group conversations and direct messages inside a workspace, at `/w/<slug>/chat`. It is
part of the workspace rather than an app of its own (compare [Mail](mail.md)): rooms live in the
sidebar, ⌘K finds them, mentions show up like everything else, and agents join conversations.

Chat belongs to a workspace's **members**. Guests have none, the same as Mail.

Admins can turn chat off for the whole workspace (**Settings → Workspace → Easel Chat**,
`settings_json.chatEnabled = false`). Every chat route then answers 403 (`requireChat`), room
sockets are refused (`admitChatRoom`), queued agent replies are dropped, and the sidebar, ⌘K and
`/chat` stop offering it. Nothing is deleted: turning it back on brings every room back.

The same section holds chat's AI settings. **Agents in chat** (`settings_json.chatAgents`, on
unless false) lets agents be brought into conversations and answer there; off, no agent is
offered or wakes, rooms keep their agent list for when it's back, and replies already queued
stay quiet. **Who can bring agents in** (`chatAgentAdders`) is `everyone` (a channel's managers,
anyone in a DM or group) or `admins`. Agents still need the Easel Agent or Custom agents AI
feature (Settings → AI). Checked in `src/server/chat/agents.ts` (`chatAgentPolicy`).

## Rooms

| Kind      | Who's in it                                                   | Name                      |
| --------- | ------------------------------------------------------------- | ------------------------- |
| `channel` | Anyone who passes its gates (public) or is added (private)    | `#lower-case-slug`, unique |
| `group`   | The people added; anyone in it can add more (up to 9 others)  | Optional; else the names   |
| `dm`      | Exactly two people. One per pair (`dm_key`), opening it twice reuses it | The other person  |

Anyone in a group can bring more people in (**Add people** in the header, the members panel
or the room's intro); they see the conversation so far. Adding people to a **DM** starts a new
group with everyone in it, as Slack does, so the DM itself stays between the two of you.

**Gates** (channels only, `src/server/chat/access.ts`). A channel can require a workspace role
(`min_role`: member or admin) and access to a teamspace at a level (`teamspace_id` +
`teamspace_level`, checked with `resolveTeamspacePermission`). Gates apply to members too, so
losing access to a teamspace takes you out of its channels without anyone tidying up. An
**announcements** channel (`post_policy = "admins"`) lets everyone read and only admins post.
Changing a channel's gates or visibility closes every live socket on it with code 4000, and the
browsers reconnect through the check again.

Channel managers are the creator (`owner`) and workspace admins. Archiving hides a channel from
everyone and stops new posts; it can be restored.

**Categories** (`chat_categories`, drizzle/0039, `src/server/chat/categories.ts`). Headings over
a workspace's channels, as on Discord, shared by everyone. Admins add, rename, reorder and delete
them (**Manage categories** in the Channels section's menu); a channel's managers choose its
category when creating it, in its settings, or from its right-click menu (`chat_rooms.category_id`).
Deleting a category leaves its channels uncategorised. Channels without one sit above the
categories. Every change tells live members to refetch their room list. Up to 50 per workspace,
names up to 40 characters.

**Browse channels** lists every channel you can see, with a filter (all / joined / not joined),
sorting (active, name, members, newest), keyboard navigation (↑ ↓, Enter to open, ⌘Enter to
join), and channels grouped by category (search flattens them, best matches first).

## Messages

D1 is the store of record (`drizzle/0036_chat.sql`):

- `chat_messages` has a per-room `seq` (from `chat_rooms.last_seq`). Unread counts are
  `last_seq - chat_members.last_read_seq`, so marking read is a single number.
- **Inline replies, not threads.** `reply_to` points at another message in the room; the reply
  shows a quoted line above it, and clicking that line jumps to the original. A reply pings its
  author by default; the `@ On/Off` switch beside "Replying to" turns that off for one reply
  (`chat_messages.reply_ping`, shown as `@Name` vs `Name` on the quoted line). Off, the person
  isn't notified, and an agent being answered doesn't wake.
- Reactions (`chat_reactions`), pins (`pinned_at`), edits (`edited_at`) and deletes (a tombstone:
  the body is cleared, the row stays so replies still point somewhere).
- Mentions are tokens in the body: `<@userId>`, `<@agent:agentId>`, `<@page:pageId>`, `<#roomId>`,
  and the room-wide `<!here>` / `<!channel>` (`<!everyone>` is read as `<!channel>`).
  `chat_mentions` indexes who was pinged so the unread badge can count mentions.
  - **Pages** show as a chip with the page's icon and title, looked up for each reader
    (`/api/pages/lookup`, batched in `src/ui/chat/page-refs.ts`), so someone who can't open the
    page sees "Private page", never its name.
  - **People outside the room** can be mentioned. They aren't told (and a mention never lets
    anyone in); the sender gets "Ada isn't in this conversation, so they weren't notified" with
    **Add them**, as on Slack. The post answers with `notInRoom` for this.
  - **@here** pings the members who have Easel open (`chat_live`); **@channel** pings every
    member. In a channel anyone who can post may use @here; @channel is for the channel's managers,
    or anyone while it has 20 members or fewer. A ping you may not send is kept as plain words.
    An edit never adds a room-wide ping.
- **Formatting** is what Discord and Slack people already type: `**bold**`, `*italic*`,
  `__underline__`, `~~strike~~`, `` `code` ``, fenced code, `> quote` (`>>>` quotes the rest),
  `#`/`##`/`###` headings, `-# small print`, `-`/`1.` lists, `||spoilers||` and links. The composer
  has the usual shortcuts (⌘B, ⌘I, ⌘U, ⌘⇧X, ⌘E, ⌘⇧S spoiler, ⌘⇧. quote, ⌘K link) and a bar of them
  over selected text.
- **Emoji and icons.** `:name` autocompletes emoji (Unicode and the workspace's own); the picker
  adds Easel's icon set. The workspace's emoji are `<:name:fileId>` (checked against
  `workspace_emoji` when posted, else kept as `:name:`), icons `<icon:Name>` or `<icon:Name:color>`.
  Reactions take either kind of emoji. A message of up to six emoji is shown large.
- **GIFs.** The GIF button beside the emoji button searches GIPHY or Tenor (trending when the
  search is empty) and sends the pick at once as its own message, as a reply if one is open.
  A GIF in a body is `<gif:WxH:https://…>`. The search runs on the server
  (`src/server/chat/gifs.ts`, `GET /api/chat/gifs?q=&next=`) with `GIPHY_API_KEY` or
  `TENOR_API_KEY` (GIPHY wins if both are set; neither means `{ provider: null }`, and the
  picker says a server admin can set one). Content is rated pg-13 / Tenor `medium`. Nothing
  about the person searching is sent, and the key never reaches the browser.
  - Every picture, picker previews included, comes through `GET /api/chat/gifs/media?u=`. It
    only fetches https URLs on GIPHY's and Tenor's media hosts (`gifHostAllowed` in
    `src/lib/chat/format.ts`, shared by server and client), with no credentials and no
    redirects off those hosts, and only returns images. So the providers never see who is
    looking.
  - When a message is posted or edited, a GIF from any other host becomes the word "GIF",
    sizes are clamped to 1–2000, and a message shows at most four. Previews, search and
    agents read a GIF as "GIF".
  - In a room a GIF shows below the words at its own size, fitted within 400×300. Its space
    is held before it loads, so the scroll doesn't jump. Under reduced motion it waits behind
    a "GIF ▶" button.
  - Favourites (the star on a GIF) are kept in the browser, per workspace, and shown above
    trending.
- **Adding emoji from chat.** "Add emoji" under the emoji picker uploads one of the
  workspace's own without going to Settings (same checks: an image up to 1 MB, a name of 2–32
  `a-z0-9_-`). It is put in at the caret, or reacted with when the picker was opened to
  react. Clicking a workspace emoji in a message shows its name.
- **Search** is FTS5 (`chat_fts`, `unicode61 remove_diacritics 2`). The rooms you can read are
  worked out first and go into the match itself (`room:("…" OR "…")`, 100 rooms a query,
  `src/lib/chat/search.ts`), so rooms you can't read never take places in the results. By
  default it covers every room you can read, public channels you haven't joined included
  (`scope=joined` keeps to yours). Filters: `kind` (channels / people), `room`, `from`,
  `after`/`before` (UTC days, inclusive); `sort=best` ranks by bm25 over the body only; `offset`
  pages up to 500 back. **Full search** is its own screen, `/chat/search` (⌘K *Search Easel
  Chat*, *Search* on the chat home, or *Search all channels* from a room's search), with the
  filters in the address bar so a search can be shared or gone back to. Hits from channels you
  haven't joined say so, and open as a preview. Results come back with the matched words between `\u0001` and `\u0002`, which
  the client turns into highlights.

Agents' messages are written with `agent_id` set and `author_id` = the person who asked.

## Live delivery

Built so that a quiet workspace costs nothing (`src/server/chat/realtime.ts`).

**In a room: `ChatRoom` Durable Object** (`src/server/durable-objects/chat-room.ts`), one per room,
hibernating WebSockets.

- A browser only connects when presence (the workspace's `WorkspacePresence` object, which every
  page already reports to) shows **someone else in the same room** (`pageId = chat:<roomId>`). On
  your own you read and write over plain HTTP and the object never wakes.
- While it has sockets the object keeps a `room_occupancy` row (`chat:<roomId>`). A write reads
  that row through a short isolate cache and only publishes when it's there.
- Typing, read receipts ("seen by") and who's here travel over the socket; nothing is stored.
- Removing someone from a room closes their socket with code 4003.

**Unreads: `ChatHub` Durable Object** (`src/server/durable-objects/chat-hub.ts`), one per workspace.

- One hibernatable WebSocket per browser (`/ws/chat-unread`), opened only while presence shows **at least
  one other person online in the workspace**. Alone, there's nobody to write to you, so there's
  no stream at all.
- The hub keeps `chat_live` (who has a stream). A write tells only the room's members who are in
  that list, and nobody when nobody is live.
- Events are small: a room id, its new `last_seq`, and whether it mentions you. The sidebar
  updates its counts; mentions also get a toast with **Open**.

**Without WebSockets** (`wsBlocked()` from `src/lib/ws-health.ts`) a room polls
`/api/chat/rooms/<id>/poll`, which records an `http_presence` row (scope `chat:<roomId>`) and
answers with how many other people are there. It polls every 45 s on its own and every 3 s while
someone else is in the room (15 s while the tab is hidden), and says goodbye with a keepalive
request on the way out. The room list refreshes once a minute while visible.

**Mixed rooms.** A polling browser also puts itself in workspace presence through the poll
(`announce` on arriving and once a minute, `leave` on the way out): the `WorkspacePresence`
object keeps it as a *visitor* in storage, with an alarm that drops it after 150 s without a
renewal. People with sockets see the visitor in the room and connect to it, so the poller counts
them (`room_occupancy`) and polls every 3 s, and its messages are pushed to them live.

When you post alone and an agent is in the room, the browser polls briefly for its reply, since
no socket would bring it (and `/api/chat/rooms/<id>/thinking` for what it's doing).

## Activities and chess

Activities are things a room does together besides talk, in the spirit of Discord's. An activity
is started in a room (the **+** button at the left of the composer, which also uploads pictures; a badge on it counts chess games waiting for your move), shows up in the
conversation as a card, and everyone who can read the room can watch it. The registry is
`src/lib/activities/registry.ts`; **chess is the only activity so far**, and the framework is
meant for more: describe it in the registry, give it a table and service under
`src/server/chat/activities/`, routes under `/api/chat/rooms/:id/activities/<id>`, and a card in
`src/ui/chat/activities/` (`card.tsx` picks it by id).

The card is an ordinary message whose whole body is `<activity:chess:GAMEID>`, so a challenge
is in the history, the unread counts, search ("Chess challenge") and push like anything else.
Only the server writes these: a typed or edited-in `<activity:` loses its bracket
(`neutraliseActivityTokens`), and activity messages can't be edited.

**Chess** (`drizzle/0046_chess.sql`, `src/server/chat/activities/chess.ts`):

- **Challenging.** In a DM it's the other person. In a group or channel it's someone in the
  room, or *anyone* (an open challenge any member can take, which joins a public channel as
  posting would). Colour is yours, or random (dealt when it's accepted). Rated or casual. One
  open challenge per person per room, five in a workspace, ten games at a time. A challenge
  nobody answers lapses after 24 hours; an unclocked game nobody moves in for 14 days ends
  unrated.
- **Playing.** The rules are **chess.js**'s; a game stores its SAN moves and the server replays
  them for every move, so only legal moves are accepted, and checkmate, stalemate, insufficient
  material, threefold repetition and the fifty-move rule end the game by themselves. Resign,
  draw offers (an offer is cleared by a move; offering back accepts), and abort before both
  sides have moved (a resignation that early is an abort too, and never rated). Anyone who can
  read the room can **spectate**; spectators have no controls.
- **Concurrency.** Every change is one guarded `UPDATE … WHERE id = ? AND rev = ?`. A move also
  names the `ply` it was made from. The loser of a race gets a `409` carrying the game as it
  stands (`error.details`), and the board catches up.
- **Elo** (`src/lib/chess/elo.ts`). Per workspace, start 1200, FIDE-style K (40 for the first 30
  games, 20 after, 10 from 2400), floor 100, rounded to whole points. Ratings move **in the same
  D1 batch** that finishes a rated game: the rating rows are written `WHERE EXISTS` a game row
  carrying this call's `rating_token`, and only the guarded finish can set it, so a game is
  never counted twice and a rating never changes without a result. Changes are stored as
  deltas on the game (`white_delta`, `black_delta`) and added to the rating, so two games
  finishing at once for one player don't overwrite each other. Casual games and aborts move
  nothing. Rankings: **Rankings** on the card, or the Activities menu
  (`GET /api/chat/activities/chess/leaderboard`).
- **Live, with or without WebSockets.** A change is pushed as `{ t: "chess" }` to the room's
  object only when someone is connected to it (`publishToRoom`, free otherwise), so no new
  object, connection or unread stream exists. Without a socket the card polls
  `GET …/activities/chess/:gameId?rev=N`, which answers `{ unchanged: true }` for one indexed
  read: every 2 s while the game is under way and its card is on screen (10 s when a socket has
  been delivering), 5 s for a challenge, hidden tabs 20 s, never once finished or off screen.
  Finished games add a line in the room (`♟ Ada beat Grace by checkmate (+16 / −16)`).
- **Clocks** (`drizzle/0049_chess_clocks.sql`, `src/lib/chess/clock.ts`). A challenge picks a
  time control from a fixed list (the server takes only preset ids): *Fischer* `10+0`, `15+10`,
  `30+0` (a bank per side that runs on its own turn, increment added after a move) or *daily*
  `1d`, `3d`, `7d` (every move gets that long, so games can be played a move at a time over days).
  The dialog defaults to `3d`; "No clock" is still there. Nothing ticks on the server: the game
  stores `deadline_at` (when the side to move runs out), and whoever looks at a flagged game
  settles it (`settleStale`, called by reads and actions), as does the **ten-minute cron sweep**
  (`sweepFlaggedGames`), so a result and its rating change never wait for someone to open the
  room. The side on the clock loses "on time"; if the other side could never have mated (bare
  king, or a lone minor piece) it is a draw; if either side hasn't moved yet it is called off
  unrated. A move that arrives after the flag fell is refused with the finished game attached.
  The card shows a countdown per side (offset by the server's clock, `serverNow`), red when
  low, and asks the server to settle when it reaches zero.
- **Your move.** When a move (or an accepted challenge) makes it someone's turn, they are told:
  a hub event `{ t: "turn" }` if Easel is open for them (a toast, or a desktop notification if
  it is in another tab; nothing when they are already looking at that room) and otherwise a web
  push (`pushChatMessage`, which respects Do not disturb and per-room mute). The ♞ button shows
  how many games are waiting on you and its menu lists them, with the time left, from
  `GET /api/chat/activities/chess/mine`. That list is fetched once, again when told, and every
  minute only while you have a game under way and the tab is visible.

## Images

The composer's image button, a paste, or a drop on the composer or the room attaches pictures
(PNG, JPEG, GIF, WebP, AVIF; up to 25 MB and 10 a message). They upload at once (`/api/files`)
and go below the words as `<img:WxH:fileId>`. The server keeps only the author's own finished
image uploads in the workspace (`settleImages`; anything else becomes the word "Image") and
notes each in `chat_files` (drizzle/0040). `fileAccess` lets whoever can read a room the file
was posted in read it (`admitChatRoom`); an edit that drops an image, or a delete, takes the
row away. Previews, search and agents read them as "Image", and agents can't post one.

## Profiles, statuses and backdrops

UI: your status and availability are one click away from the smiley button in the sidebar's
foot (`src/ui/profile/quick-status.tsx`: flip Online/Busy/Away, pick a suggested status, clear it;
"Custom status…" opens the full dialog). The profile editor edits right on the preview card:
use the buttons on the banner and picture (they show on hover), or drop an image on the banner.

**Profiles** live in `user_profiles` (drizzle/0045), two layers per person. The row with
`workspace_id = ''` is their default: status, availability, bio, pronouns, two accent colours.
A row per workspace overrides those fields there, and is the only place a **picture** or
**banner** can be (`avatar_file_id`, `banner_file_id`). A null field inherits. Chat dresses
every person it sends (`peopleById(ids, workspaceId)`, `workspacePeople`) with the merged
profile: their picture in this workspace, status and colours (`src/server/profiles`).

Pictures and banners are ordinary uploads in the workspace (`POST /api/files/presign`), so they
count against its storage quota. `PATCH /api/me/profile` accepts only the caller's own finished
PNG/JPEG/WebP/GIF upload in that workspace (picture 4 MB, banner 8 MB). GIF and animated WebP are
stored and served as uploaded, so they keep moving. A replaced file is deleted unless a page, a
chat message, a backdrop or another profile still names it (`releaseMedia`). They are served by
`/api/profile-media/<fileId>`: one indexed lookup, readable by active members of that workspace
while the file is on a profile, cached for good (ids are never reused).

**Status** is emoji, text (80 characters), an availability (`auto`, `busy`, `away`) and an
optional `status_expires_at`. It is global and set with `PUT /api/me/status`; an expired one is
simply not returned. `busy` and `away` replace the online dot in member lists. The member list
re-reads once a minute while open, so statuses stay fresh without a socket.

**Backdrops** are a preset, a colour, or one of your own uploads with blur and fade
(`src/lib/chat/background.ts`). Presets and colours are translucent over `--bg-primary`, and a
picture gets a `--bg-primary` scrim, so they follow any theme. Two layers, in every kind of
conversation:

- The **conversation's** (`chat_rooms.background_json`, drizzle/0048) is what everyone sees. It is
  set with `PUT /api/chat/rooms/<id>/background` (`null` clears), posts a system line, and
  refreshes open rooms. Who may: either person in a DM, a group's owner, a channel's owners, and
  workspace admins (`canShareBackground` on the summary). A picture is the setter's own upload,
  counted against the workspace, served to the room by `GET /api/chat/rooms/<id>/background?f=`.
- A person's **own** (`chat_members.background_json`, `PATCH /api/chat/rooms/<id>/prefs`
  `background`) wins over it for them alone. `{"kind":"none"}` means "no backdrop even though the
  room has one" and `null` means "follow the room".

The summary's `background` is the one you see, `backgroundSource` says whether it is `own` or
`shared`, and `sharedBackground` is the room's. Replaced pictures are released unless a profile,
a member's choice or the room still names them.

## Notifications

For the messages that get the in-app toast (mentions, replies, DMs and groups; rooms set to
*Nothing* never):

- **Easel open, looking elsewhere**: the unread stream shows a desktop notification
  (`src/ui/chat/notifications.tsx`), through the service worker when there is one.
- **Easel closed**: Web Push (`src/server/push`). Browsers that turned notifications on keep a
  row in `push_subscriptions` (drizzle/0041). After a message is written, members it pings who
  aren't in `chat_live` are pushed to, unless the room is muted for them or they're on do not
  disturb: one D1 read, then one encrypted request per browser (RFC 8291 / 8292 on WebCrypto,
  VAPID tokens reused for hours), all after the response. Push services answering 404/410 lose
  their row. Only push service hosts are accepted as endpoints. `public/sw.js` shows the push
  (unless an Easel tab is focused) and opens the message when clicked. Needs the
  `VAPID_PRIVATE_KEY` secret (a P-256 private JWK); without it only open tabs notify.
- **Asking.** The chat screen invites people to turn them on, once per device, only while the
  browser hasn't been asked. Settings → Notifications has *Notifications on this device*
  (on/off just for that browser) and **Do not disturb** (30 min to "until I turn it off",
  `notification_prefs.dndUntil`), which holds chat toasts, desktop notifications, pushes and
  Discord DMs. Signing out unsubscribes the browser first.

## Agents

Easel Agent and custom agents (`src/server/chat/agents.ts`) can be brought into channels and
groups from the room header (**Agents**). Up to ten per room.

- An agent replies when it's **mentioned** (`@Easel Agent`) or when someone **replies to one of its
  messages** with the ping left on. Woken by a reply, it is shown which of its answers it is
  being answered on, so it carries on from there. At most three agents wake per message.
- Each reply is a queued job (`chat_agent`), run once per agent per message
  (`agent_once:chat:<agentId>:<messageId>`), as the person who asked: the agent can only see and
  do what they can. It gets the last 30 messages of the room as fenced context, uses the usual AI
  limits and costs, and answers as an inline reply.
- It has the usual agent tools (search and read pages, write pages and databases, the web,
  images), plus two for chat (`src/server/chat/agent-tools.ts`): `read_chat` reads further back in
  the conversation (or a public channel) and `search_chat` searches it and the public channels.
  The answer is read by everyone in the room, so these never reach the asker's DMs, groups or
  private channels.
- While it works the room shows what it's doing ("Searching the workspace for …"), at most every
  1.2 s. Pending replies are kept in `chat_agent_runs` (`drizzle/0037`) with that line, so a
  reload mid-answer still shows the agent thinking.
- It links pages as `<@page:id>` chips, and its answer ends with small print naming the pages it
  made and the sources it cited. It never pings anyone: person, agent and room-wide mentions in
  its text become plain words.
- When the provider has retired the chosen model, the next offered model answers instead (the
  dead one is remembered for half an hour), and so do @mentions in comments.
- If it fails, it says so in the room as a system line.

## Client

`src/ui/chat/`:

- `store.tsx`: `ChatProvider` (in the workspace layout) holds the room list, unread totals, the
  people and agents directory, and the unread stream. The sidebar, ⌘K and the chat screen all
  read it.
- `room-view.tsx`: a room. Optimistic sends with a client-made id, scroll anchoring, load older
  and newer around a linked message, an unread divider, jump to present.
- `message.tsx`, `composer.tsx`, `body.tsx`: rows (grouped within seven minutes), hover tools,
  a right-click menu (quick reactions, reply, quote, edit, pin, mark unread, copy, delete;
  selected text and links keep the browser's own menu), reactions, and the composer with
  `@`/`#`/`:` suggestions and per-room drafts. The `@` list puts who's in the room now and whoever
  spoke last first, then other members, @here/@channel, people outside the room (marked "won't be
  notified") and matching pages.
- `dialogs.tsx`: create channel, new message, browse, add people, room settings, agents.
- `categories.tsx`: the categories dialog (add, rename in place, drag to reorder, delete).
- Styles and motion are in `src/ui/styles/chat.css` (`easel-chat-*`), with the sidebar's chat
  rows, categories, browse filters and the categories dialog in `chat-organize.css`. Animations respect reduced
  motion through the global rules in `globals.css`.

**Sidebar.** Three items in `src/lib/sidebar-prefs.ts`: *Easel Chat* (a link with the mention
count), and the *Channels* and *Direct messages* sections. They are hidden in the default layout
and shown in the **Chat** layout, which every workspace gets (existing ones gain it on load,
`LAYOUT = 4`). Opening any chat screen switches the sidebar to the Chat layout without saving it,
so leaving chat puts back what you had.

**Arranging conversations.** Any conversation can be dragged (or moved from its right-click menu,
*Move to*) into another sidebar section: *Favourites*, a teamspace's section, a section of your
own, or back to *Channels* / *Direct messages*. This is personal (`placements` in the sidebar
prefs, keyed by section, in order) and a conversation lives in one place at a time. A placed
conversation shows where it was put only while that section is in the layout on screen;
otherwise it falls back to its usual section, so nothing goes missing. Inside Channels, channels
appear under their categories (collapsible, remembered per browser).

**Your own sections.** *New section…* (in a section's menu, the layout editor's *Add section*, or
*Move to*) makes a named section (`customSections`, up to 20) that holds conversations and page
shortcuts. Like teamspaces, a section is an item a layout shows or hides; deleting it sends its
conversations back to their usual places. `src/ui/app/sidebar-chat.tsx` renders them, with the
helpers in `src/lib/sidebar-prefs.ts` (`placeEntry`, `placedSection`, `addCustomSection`).

**Quick find.** Matching rooms show under *Easel Chat* while you type, after the best page
matches; typing `#name` shows only rooms. Commands: *Go to Easel Chat*, *New message*,
*New channel*, *Browse channels*, *Search Easel Chat*.

## API

All under `/api/chat`, all workspace-scoped (`requireChat`, `src/server/chat/context.ts`):

| Route                                           | Methods            |
| ----------------------------------------------- | ------------------ |
| `rooms`                                         | GET, POST (channel / group / dm) |
| `rooms/:id`                                     | GET, PATCH, DELETE (`?restore=1`) |
| `rooms/:id/join`, `rooms/:id/leave`             | POST               |
| `rooms/:id/members`                             | GET, POST, DELETE `?userId=` |
| `rooms/:id/prefs`                               | PATCH (notify, hidden) |
| `rooms/:id/read`                                | POST `{seq, unread?}` |
| `rooms/:id/messages`                            | GET (`before`/`after`/`around`), POST |
| `rooms/:id/messages/:messageId`                 | PATCH, DELETE      |
| `rooms/:id/messages/:messageId/reactions`, `/pin` | POST            |
| `rooms/:id/pins`, `rooms/:id/agents`, `rooms/:id/poll`, `rooms/:id/thinking` | GET / POST / DELETE |
| `categories`                                    | GET, POST, PATCH `{order}` (admins) |
| `categories/:id`                                | PATCH `{name}`, DELETE (admins) |
| `search`                                        | GET `q, scope, kind, room, from, after, before, sort, limit, offset` |
| `rooms/:id/automations`, `automations/:id`      | GET, POST / PATCH, DELETE |
| `rooms/:id/whispers`                            | GET, DELETE `?id=` |
| `browse`, `agents`, `people`                    | GET                |
| `gifs`, `gifs/media`                            | GET                |
| `rooms/:id/activities/chess`                    | POST (challenge)   |
| `rooms/:id/activities/chess/:gameId`            | GET (`?rev=`), POST (accept, decline, cancel, move, resign, abort, offerDraw, acceptDraw, declineDraw) |
| `activities/chess/leaderboard`                  | GET                |

The room socket is `/ws/chat/<roomId>` in the Worker (`src/server/ws.ts`), checked with
`admitChatRoom` before it reaches the object.

## Automations

Slackbot-style rules (`src/server/chat/automations.ts`, shared model in `src/lib/chat/automations.ts`,
table `chat_automations`). A rule watches one conversation, or every channel (`room_id` NULL, admins
only; DMs and groups only if the rule opts in with `include_dms`, and then text replies only), for keywords and answers with text its author wrote (`{user}`,
`{channel}`, `{keyword}` filled in) or an AI reply. It is a paid plan feature: the `automations`
entitlement, same as database automations.

- `postMessage` calls `respondToMessage` after the write. Matching ignores quotes, code, mentions
  and pictures, never fires on the bot's, an agent's or a system line, and costs one isolate-cached
  read (15 s) per workspace when nothing matches. What answers is re-read from D1 first, so a rule
  switched off a moment ago stays quiet.
- Each rule has a cooldown (`jobs_dedup` claims): per conversation when public, per person when
  private. AI rules wait at least 30 s, at most three rules answer one message.
- Public answers are messages from the bot (`agent_id = 'bot'`, shown as "Easel Bot", written
  as the person who set it off, replying to them, pinging nobody). AI answers run in the queue
  (`chat_automation`), single-shot through `generateText` (usage kind `chat_bot`, the workspace's
  quick model, the room's last messages as context, no tools), under the "agent" AI feature and the
  workspace's AI budget. Failures never post; the rule keeps `last_error` for the editor.
- Private answers are *whispers* (`chat_whispers`): not messages, no sequence number, so nobody
  else sees an unread. They ride along on the sender's `postMessage` response (text), arrive by
  polling `rooms/:id/whispers` (AI; no socket carries them), come back with the first page when a
  room opens, and are swept after a day. Dismiss deletes one.
