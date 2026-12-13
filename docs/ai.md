# AI

AI in Easel is optional. A deployment with no OpenRouter key has no AI anywhere: no buttons, no
menu entries, no settings tab. With a key it is still off until a platform admin turns it on for
a workspace. Everything below describes what happens after that.

Every model call goes to [OpenRouter](https://openrouter.ai) from one file,
`src/server/ai/openrouter.ts`, with plain `fetch`. There is no AI SDK in the bundle and no
Workers AI binding; `pnpm audit:ai` (run in CI) fails the build if either appears, or if any
other source file calls a model provider or reads the key.

## Who controls what

Three layers. Each can only narrow the one above it.

| Layer | Who | Where | What they decide | Stored in |
|---|---|---|---|---|
| Platform | whoever deploys Easel | `OPENROUTER_API_KEY` secret; Admin console → AI | whether AI exists at all, the platform-wide switch, defaults for new workspaces | the secret; `platform_settings` key `ai` |
| Grant | platform admins | Admin console → AI, and each workspace's page | AI on or off for the workspace, **which models it may use** (chosen from the OpenRouter catalog, free ones included), a monthly budget, caps (images, web search, custom agents, connected tools, API) | `workspace_ai` grant columns |
| Settings | workspace owners and admins | Settings → AI | which features are on, who may use AI and who may build agents, which granted models Easel Agent and custom agents offer (separately, each with a default), what AI may see and do, zero-retention routing, house instructions | `workspace_ai.settings_json` |

A person then gets `AiClientState` (`useAi()` in the browser): which features they can use and
which models they can pick. The server resolves it once in the workspace layout, so the first
paint is already right and no component asks "is AI on?" for itself.

`requireAi(ctx, feature)` (`src/server/ai/config.ts`) is the guard at the top of every AI route.
It answers all three layers from one row read that is cached in the isolate, and refuses with the
reason: not configured, platform off, workspace off, no models, admins only, or over budget.

### The model catalog

Admin console → AI → Models loads OpenRouter's public model list (text and image models: asked
for with `output_modalities=text,image`, since by default OpenRouter lists only models that
write text, which leaves out image models that only draw, such as FLUX, Recraft and Seedream) once (cached at the edge for six
hours, in the isolate for ten minutes) and searches, filters and sorts it in the browser. A
platform admin picks a workspace's models there. The picked models are saved **with a snapshot of
their price and capabilities**, so everyday requests never load the catalog; the daily cron
refreshes the snapshots. Routers (`openrouter/auto`) and `:batch` endpoints are left out: a router
cannot be price-capped, and a batch endpoint answers hours later.

Image models are read against the image router's own list as well (`/images/models`): only a
model it serves can draw here, and one that only returns SVG (Recraft's vector models) can't be
stored as an image, so either loses its image side. Each image model's snapshot carries the
shapes it takes (`imageRatios`) and whether it takes pictures in (`imageReferences`, which is what
editing needs).

### Files in a conversation

The prompt takes files: the paperclip, a paste or a drop, up to six per message, uploaded through
the normal file pipeline. `src/server/ai/attachments.ts` decides what the model gets: text files
(Markdown, CSV, JSON, code…) written into the message, up to 40,000 characters; pictures as images
for a model that can see (and a line saying so for one that can't); PDFs as file parts, which
OpenRouter's free `pdf-text` parser reads for models that can't; anything else by name. Pictures
and PDFs are kept in the conversation as `easel-file:<id>` references and resolved only as each
request is sent (a signed link when storage can sign one, the bytes otherwise), after checking
again that the person can read the file; only the last three messages with files keep them, and
older ones are named. Agents read files on pages the same way with `read_file`, and look at
pictures with `view_image`.

### Making images

The slash menu's AI image is a block: a prompt, a shape, a model (the picker remembers the last
one chosen in the workspace, per browser) and the picture, stored as an ordinary file. It can be
made again, its prompt edited, or turned into a plain image. Selecting an image offers Edit with
AI, and agents call `generate_image`, naming a model when the person did ("make it with FLUX").

`createAiImage` (`src/server/ai/images.ts`) makes one request at a time and works to get a picture
back: the shape asked for is fitted to the nearest one the model takes; a busy or briefly broken
model (429, 5xx, timeouts) is tried again after 1.5 s and 4 s; a request it turns down (400) is
tried once without a shape; an answer with no picture is tried once more; and when the model
still can't, one other image model of the workspace's (its default first) gets the same request,
and the result says which model made it ("FLUX.2 Pro couldn’t make it, so this one is from
Seedream"). While it draws, the space it will fill shows a slow, warm Perlin field
(`NoisePlaceholder`): seeded by the prompt and the moment, coloured from coral to amber by the
prompt, pale in light mode and ember-dark in dark, the same in the block, "AI image" and a chat
where an agent is making one. A refused prompt (403), the account (401, 402) and the budget are never retried. Every
answer is billed as the provider bills it. The browser asks `/api/ai/image` for a stream: a
comment every ten seconds keeps a slow model's request alive, and `progress` events say when it is
trying again or turning to another model; without `Accept: text/event-stream` it answers with
plain JSON.

### Permissions

An agent acts with the permissions of the person it is acting for, checked on every page it
touches with the same `resolvePagePermission` the rest of the app uses. It can never read or
change something that person could not. On top of that:

- workspace AI permissions switch off whole kinds of action (create pages, edit pages, edit
  databases, move to Trash, search the web) and name teamspaces AI must never touch;
- "Review edits before they are applied" makes changes to existing pages arrive as suggestions
  to accept or reject instead of being applied;
- a custom agent can be scoped to chosen pages and teamspaces, and that scope is applied on top
  of the access of whoever it is acting as;
- nothing AI does deletes for good. At most it moves a page to Trash, and only where allowed;
- guests get writing tools on pages they can edit, if the workspace allows it, and nothing else.

**Acting as.** When a person asks (chat, an embedded agent, "Run now", a reply to an agent's
message), the agent acts as that person. When nobody is asking (a schedule, a check-in, a page or
row trigger, a webhook, a message from another agent), a custom agent acts as its creator, and
stops running if its creator is no longer an active member of the workspace.

Everything AI reads from pages, databases, the web or a connected tool is treated as data, never
as instructions; prompts say so, and tool output cannot change who an agent acts as or what it
may reach. Every change AI makes, and everything it sends outside Easel, is written to
`ai_actions` and shown in Settings → AI → Activity.

### Privacy

- The OpenRouter key stays on the server. It is never sent to a browser and never stored in D1.
- Credentials for connected tools are sealed with AES-256-GCM before they are stored
  (`src/server/ai/secrets.ts`, key derived from `SESSION_SECRET`) and are never returned.
- "Zero data retention" in Settings → AI → Privacy adds OpenRouter's `provider.zdr` to every
  request, so they are routed only to endpoints that keep nothing after answering. Some models
  have no such endpoint and stop being available.
- Prompts, page content and secrets are not logged.

Certifications such as SOC 2 and ISO 27001 belong to whoever operates a deployment and to the
providers behind it. They are not something this code can supply.

## What it costs to run

Two bills: Cloudflare, and tokens.

### Cloudflare

- **Only interactive replies run in a Durable Object.** Waiting for a model is I/O: inside a
  Worker request or a queue consumer that wait is free, while a Durable Object is billed for the
  time it is held in memory. Scheduled, triggered and comment-mention runs therefore live in
  queue jobs. A reply someone is waiting for (a chat message, a mention in a page) runs in
  `AgentRun`, one object per conversation, so closing the tab doesn't stop it and coming back
  picks it up live; that duration is the price of a reply that survives a refresh, and the object
  keeps nothing once the run ends.
- **A reply that asks another agent sleeps while it waits.** `call_agent` in a conversation's
  object doesn't run the other agent there: the reply saves where it stands (a checkpoint of the
  loop, in chunked object storage), sets a 20-minute deadline alarm, sends an `agent_subcall`
  job per agent asked and closes its streams, so the object is evicted. The job runs the agent
  in the queue, writing its own conversation, then posts the answer to the object's `/resume`,
  which carries on as the same run (same `ai_runs` row, billed once). Browsers watching look in
  every few seconds with a request that replays what is done and ends at once
  (`PAUSED_LOOK_MS`), never holding the object open. A stop while asleep closes the reply at
  once, and an agent still in the queue then doesn't start (`/waiting`); a job that never
  answers is covered by the deadline. The queue's 10-second batch window can add that much
  before the other agent starts.
- **Responses are streamed, not buffered.** Model output goes to the browser as it arrives
  (`sseResponse` / `streamText` in `src/server/ai/complete.ts`), so a long answer costs almost no
  CPU or memory in the Worker.
- **Metering is one upsert per call** into `ai_usage_daily`, sent with `waitUntil`. The budget
  check reads a month-to-date total cached in the isolate and bumped locally, so checking a
  budget costs no query on a warm isolate.
- **No polling and no new cron trigger.** Scheduled agents ride the existing hourly cron with one
  indexed read for the agents that are due. Background work goes through the existing queue.
- **Live AI edits wake a page's Durable Object only as much as a person typing would.** Edits are
  batched, and when nobody has the page open they are applied in one request with no presence.
- **No AI SDK.** The whole provider client is one small file.

### Tokens

- One-shot work (writing tools, AI blocks, autofill, formula help, titles) uses the workspace's
  fast model: the admin's pick, or the cheapest granted model.
- Prompts are short, context is capped (a slice of the page, a handful of search results), output
  is capped, and agent runs are capped by steps and can be capped by cost.
- Multi-step agent runs ask for provider prompt caching and keep the system prompt and tool list
  byte-stable across steps so the cache is hit.
- Rarely used tools are deferred. A run is sent its everyday tools in full (search, read, create
  and edit pages, query and change rows, calculate) and a one-line menu of the rest; the model
  loads what it needs with `load_tools`, or simply calls one, which loads it then and there.
  Tools a conversation already used, and ones a run plainly needs (reading links in research,
  commenting in a mention, messaging in a watch), are loaded from the start. Connected tools are
  deferred once a run has more than four. That cuts the tool definitions a step carries to
  about a third (a default chat goes from about 9,200 tokens to 2,500), and a step that loads
  tools appends them after the rest, so it costs one prompt-cache miss and no more.
- Autofill makes one call per row for all of that row's AI properties, and only sends a row again
  when a hash of what the model would read has changed.
- The monthly budget set by the platform admin is enforced before every call. Costs come from
  what OpenRouter reports for each call (`usage.cost`), not from an estimate.

One credit is a tenth of a cent, so $1 is 1,000 credits and a free model costs none.

## Features

| Feature | Where | Switch in Settings → AI |
|---|---|---|
| Easel Agent: a personal agent that searches, answers with citations, and creates and edits pages and databases | the agent panel (topbar, sidebar, keyboard shortcut), `/w/<slug>/ai` | Easel Agent |
| Research mode: longer, multi-step reports with sources | the agent's Ask / Research toggle | Research mode |
| Ask in search | the quick switcher, when the query reads like a question | Ask in search |
| Skills: reusable instructions the agent loads on demand, private or shared | AI hub → Skills, `/` in the prompt | Easel Agent |
| Suggested edits: the agent proposes, you accept or reject each change in the page | the page, top to bottom | Easel Agent (forced by "Review edits") |
| Custom agents: shareable agents with their own instructions, model, tools, access and triggers | AI hub → Agents | Custom agents |
| Sub-agents, agent-to-agent messages, check-ins, messages to people | each agent's settings | Custom agents |
| Embedded agents | `/agent` in a page | Custom agents |
| Connected tools: MCP servers and HTTP tools | AI hub → Connected tools | Connected tools |
| Writing tools: improve, fix, shorten, lengthen, tone, translate, reformat, summarise, action items, draft | select text → Ask AI; Space on an empty line; the slash menu; the AI bar at the foot of a page | Writing tools |
| Summarise changes: what changed between two versions of a page | page history | Writing tools |
| Summarise thread: what a comment thread raised, decided and left open | a thread of four or more comments | Writing tools |
| Describe a query: PromQL for a Grafana chart, checked against Grafana before it is shown | each query of a Grafana block | Writing tools |
| AI blocks: a block with a saved prompt, refreshed on demand | the slash menu | AI blocks |
| Image generation and editing | the slash menu; an image's menu | Image generation |
| Autofill and formula help | a property's menu → Autofill; new property → AI autofill; the formula editor | Database autofill |
| AI filters: a view's filters and sorts from a sentence | a database's Filter menu | Database autofill |
| Describe your database: a new database from a sentence | the database templates gallery | Database autofill |
| Describe records: new rows or base records from a sentence or rough notes | a database's New menu → Describe with AI; beside a table's or list's + New; a base table's Describe button | Database autofill |
| Agent API and MCP server | see docs/api.md | Agent API and MCP |

### AI as a teammate on the page

When AI writes into a page, it writes into the shared document as the text arrives, and everyone
on the page sees it happen, with a violet cursor carrying the AI's name (Easel AI, Easel Agent, or
the custom agent's name). The model call itself still runs in the Worker; only batched edits
reach the page's Durable Object.

### Easel Agent

Opens from the round button at the bottom right of a page, the top bar, the Agents section of
the sidebar, or ⌘J / Ctrl+J. A run is a loop: the model asks for tools, Easel runs them, the
results go back, until it answers. Reads run in parallel and writes in order. A run stops at its
step cap (30, or 60 in research mode), when the workspace budget is reached, or when you press
Stop; a tool call repeated without anything changing in between is refused, which is what stops
a model going round in circles. Each run is one `ai_runs` row written at the start and updated
once at the end, with the changes it made batched into `ai_actions` in the same write.

The browser sends the person's time zone with each message, so "today", "this week" and
"tomorrow at 9" mean their day; a custom agent's scheduled run uses its schedule's time zone.

Besides searching and reading, the agent can create pages and databases, edit and rename pages,
propose suggested edits, add rows, properties and views, move pages, leave comments (anchored to
a block or as a reply in a thread) and, where allowed, move pages to Trash. Each tool appears
only when the workspace's AI permissions allow it; a change is reported as done only when a tool
result confirms it.

**Building structures.** Databases can be made with relations (one- or two-way), rollups,
formulas (compiled with the real formula engine before anything is created), unique IDs, number
formats, coloured options, status groups and views (table, board, list, gallery, calendar,
timeline, chart, with grouping, sorts and filters). `build_structure` makes a whole system in
one call: a page tree, up to eight databases linked to each other, and rows whose relations
point at other rows by title. The whole plan is checked before anything is written, and every
problem comes back at once; a plan with problems writes nothing. Person cells take names,
@handles or "me", and a name that matches nobody, or more than one person, is reported rather
than guessed.

**Reading beyond the page.** With web access on, the agent can open a specific link
(`read_url`: public addresses only, checked again on every redirect, text types only, size and
count capped) as well as search. With a vision model it can look at an image on a page the
person can see, or on the web (`view_image`). `calculate` does exact arithmetic and date maths
with the formula engine instead of in the model's head. `recent_activity` answers "what changed
this week" and "what did Sam work on" from the pages and activity the person can see, and
`find_people` looks up members by name (no email addresses) so rows can be assigned and people
mentioned.

**Bases.** Bases have no page body, so they have tools of their own (deferred, under "Bases"):
`read_base` lists a base's tables, fields (types, options, link targets, what computed fields
read) and views; `query_base` pages through records with filters and sorts given by field name,
showing linked records by their primary values; `summarise_base` counts and totals the whole
matching set in SQL, grouped by a field or by day, week, month, quarter or year, which is how a
run answers questions about a large table without reading every record; `get_base_record` reads
one record in full. They need view access to the base, respect excluded teamspaces and a custom
agent's scope, and a run opened on a base loads the first two from the start. A filter with an
unknown field, an operator the field doesn't have or a value that doesn't fit is refused with
the valid choices, never dropped.

**Links a run may open.** A run that can read private pages and fetch from the web could be
steered by a hostile page into opening an address with private data in it. So `read_url` and
`view_image` open only links that have already appeared, verbatim, where the run can trust them:
the person's messages, a page, row or search result a tool returned, a link on a page it opened,
or the workspace's and agent's instructions. The model can follow a link but never build one;
its own words, a sub-agent's prompt and another agent's message don't count.

Conversations are private to the person who had them: other members and admins cannot read
them. Long conversations are trimmed before they are sent again (old tool results shortened,
the oldest turns dropped), so a long thread does not get more expensive with every message.

**In the conversation.** Each answer can be copied, regenerated (the last one, including in a
conversation reopened from history), saved as a page, or added to the end of the page open
beside the panel ("Add to page": ordinary blocks written by the person, filling the page's
trailing empty lines, with Undo in the toast). The last message sent can be edited in place and
sent again, which replaces it and its answer. The panel is resized by dragging its left edge
(remembered per browser, double-click to reset), and thinking effort is a gauge in the composer
that shows a word only once something other than the workspace default is picked.

When the agent edits a page, the Worker sends block edits to the page's Durable Object, which
applies them to the live document and announces the agent as a participant (`ai:<runId>` in
awareness) so its cursor shows where it is writing. A version of the page is saved before a
run's first edit to it, since those edits are not in anyone's undo history.

### Writing in a page

Select text and choose Ask AI (or ⌘J / Ctrl+J), press Space on an empty line, pick Ask AI in a
block's handle menu (the block, or every block picked with it), or use the AI group in the slash
menu. Selected text can be improved, fixed, shortened, lengthened, simplified, put in another
tone, translated, explained, summarised, mined for action items, or reformatted as a table, a
bulleted, numbered or check list, or paragraphs (layout only: every fact stays). From the caret
it can continue writing, summarise the page, find its action items, or draft a brainstorm,
outline, blog post, agenda, pros and cons, email, meeting notes, project brief or status update;
the team-page shapes leave unknown details as [placeholders] rather than inventing them. Text arrives in the shared document marked as pending (a violet wash) until the person who
asked keeps or discards it; the whole exchange is one undo step for them. If they leave before
deciding, anyone who can edit the page can keep or remove what was written. Pending marking
never reaches exports, search or published pages.

The menu under the prompt is driven by the keyboard, as Notion's is. Typing filters it; a word
or two that names a command ("fix", "tone", "outline") picks that command, and anything longer
is sent as an instruction ("Ask AI: …"). The last three instructions a person typed come back at
the top under Recent (kept in their browser, separately for selections and for drafting). Once
something is written, the same list offers what to do with it: Replace selection or Insert below
(whichever the request implies comes first, so Enter takes it), Done for a draft, Continue
writing (the next part follows what is there, which stays put), make it shorter, longer or
simpler, change its tone, translate it, try again, or discard it. Typing instead reworks the
result with that instruction.

The AI bar (`src/editor/ai/dock.tsx`) is the same tools from the foot of the page, as in Google
Docs: an empty wide capsule (just the AI mark) centred under the page's column that opens into a prompt with a row of
starters (keep writing, summarise, action items, meeting notes, email, and More for the full
menu). With text selected it works on the selection (shown as a chip that can be dropped) and
offers improve, fix, shorter and summarise instead. Otherwise it writes at the caret if the person
has been in the page, or at the end of the page if not. Sending hands the request to the inline
writing panel at that spot, so what comes back is pending and kept or discarded exactly as above;
the bar folds away while it is open. It calls the same `/api/ai/write` endpoint and nothing else:
it reads the page and writes text, with no search, no other pages and no tools. It shows on a
page's own body and on a row's page in its peek (a side peek or the centred dialog, where it sits
inside that surface so the dialog's focus trap doesn't lock it out), only where the person can use
the writing tools and edit, and not on narrow screens, where Space and the slash menu do the same.

A database page has the same bar (`src/database/ui/ai-bar.tsx`, sharing `dock-frame.tsx`), but what
is typed describes a change to the database (add rows, update rows, add a property, filter, tidy
up). Sending hands it to Easel Agent with the database as the page it is about, and the agent makes
the change with its row, property and view tools. It needs the agent and edit access, and isn't
shown on a wiki or a locked database.

### Custom agents

Built in AI hub → Agents, from a sentence or from scratch: instructions, a model (or the
workspace default for custom agents), tools, access, triggers, an illustrated avatar and colour.

| Trigger | Runs |
|---|---|
| Schedule | hourly, daily, weekdays, weekly or monthly at a chosen time and time zone |
| Check-in | on a schedule, to look at what it is responsible for and act only if needed; a run with nothing to do is quiet (see below) |
| Watch | when chosen pages, databases or teamspaces change: soon after, or as an hourly or daily digest (see below) |
| Page created or updated, row created or updated | once edits have settled, never for the agent's own changes |
| A mention in a comment or a page (no trigger needed; see below) | as the person who mentioned it |
| Webhook | `POST /api/ai/hooks/<token>`; the token is shown once and stored hashed |
| A message from another agent | see below |
| Run now, chat, an embedded agent in a page | as the person asking |

Scheduled work rides the existing hourly cron: one indexed read finds the agents that are due and
queues one job each. The job, not the cron, moves `next_run_at` forward with a compare-and-swap,
so a repeated cron run or a redelivered queue message still runs the agent once. An agent that
fails three runs in a row is paused and its creator is told.

**Conversations.** An agent is meant to feel like someone you message: by default (*One
conversation*, also what an unset setting means) each person has a single ongoing conversation
with it, named after it, with no "New chat". The panel, the hub, the sidebar and an embedded
agent all open it, and everything the agent does for that person lands there, as a section of it:
check-ins, schedules, watches, webhooks, messages, mentions it answers privately, and requests
from other agents ("Asked by Easel Agent"). Each run is given what came before, so it remembers,
marks the conversation unread, and is told it is in an ongoing chat, so it writes like one: short,
the point first, no report headings unless asked. The main thread is the one the person chats in
(`continuingThreadId`), not merely the one that moved last, so an old per-run conversation or
another agent's request can't take its place. One-conversation agents run one at a time, since
their runs share a thread. *A thread for each* keeps the old behaviour: every chat is its own
thread, every firing of a trigger starts one named after what fired it ("Row added · Fix login
bug", "Check-in · 15 Nov"), and up to three runs go side by side.

**Every run leaves a conversation, and it can be read while the run works.** Runs nobody is
chatting in (a schedule, a check-in, a watch, a webhook, a message, an agent asked by another)
open their conversation before they start: the question first, then the reply as it goes,
saved at most every few seconds with only the steps that have finished, so a run that dies
mid-step leaves what it did and never a step that looks busy forever. Opening one while it runs
shows "still working" and reads it again every few seconds (from D1 alone, paused while the tab
is hidden) until the run is done. The agent's Activity shows each run its own question and reply
(found by the reply's `run_id`, not the conversation's first turn), what it has done so far
while it is running, and a link to the conversation for the person it belongs to.

**Runs as sections, and quiet runs.** A run's question is stored with a run mark (its kind,
heading and time), so a conversation draws it as a slim, collapsible section of the agent's own
work ("Check-in · 14:00 · 3 steps") rather than as something the person said, and a check-in's
standing orders are never shown; what it was asked to look at is, if the person wrote anything.
What the run said to the person stays in view under the heading, and its steps fold away. A
check-in or watch is judged by its answer (what its last step said); what it said on the way
while calling tools ("Let me check…") is kept apart as its thoughts, folded under the heading.
It has nothing to say, and is quiet, when its answer is the quiet word, or nothing once tool
calls the model wrote out as text are taken away (they never ran), or ends on the quiet word.
Models asked for the quiet word often write "nothing needs action" in a paragraph instead, so an
answer without it gets a second opinion: one call on the fast model, billed as a helper, asks
whether it gives the person anything (news, a problem, a question, a decision, a follow-up,
something the agent did) or only says all is well. Only the first is sent; a failed call sends
it, so nothing real is swallowed. A quiet run is never unread and never notifies. In its own thread it is archived; in a continuing conversation it stays as a
collapsed section ("Looked, nothing to raise"), a stretch of them folds into one line ("5
check-ins · 9:00 – 14:00"), it doesn't move the thread up the list, it stores no model context
(so later runs never pay to read it again, and it doesn't use up one of the turns a conversation
keeps), and it is removed after seven days. Such runs are reminded of the quiet word, and that
tools are off, on their last step, and are never nudged into writing a reply they didn't write.
A conversation opens on its newest 200 messages, with "Show earlier" for the rest.

### Personality and memory

Every custom agent has its own page, and Easel Agent has one per workspace: a real page (blocks,
live editing, history, comments, sharing) that belongs to the agent rather than to anyone. It
never appears in a sidebar, can't be moved, duplicated, published or put in Trash on its own,
and is archived and restored with its agent. The agent's creator edits it, everyone who can use
a workspace agent (or Easel Agent) can read it, a private agent's page is its creator's alone,
and owners and admins have full access by role; the share dialog works as on any page. Open it
from the agent's settings, the panel header, or (for Easel Agent) the AI hub.

The page has three parts, and the agent reads them at the start of every run:

- **Personality** is written by people: tone, voice and character. The agent adopts it, but it
  never overrides the safety rules, permissions or the workspace's own guidance.
- **Memory** is short, dated notes. The agent keeps them with `remember` and `forget`; people can
  edit them too. They are given to the model as background facts, never as instructions. The
  agent can't touch Personality or anything outside Memory and Follow-ups, and notes are capped
  (30 of up to 300 characters).
- **Follow-ups** are topics the agent means to come back to, the way a teammate checks back: a
  deadline, a review, a launch, a decision still open, something someone was unsure about. The
  agent adds one with `follow_up` and the first day it is worth raising ("From 18 Nov 2026 · Ask
  Thomas how the moderator review went (noted 15 Nov 2026)"), and closes it with `forget` once
  raised or settled; people can add or remove them too. Every run sees them, the due ones first
  and marked, and is told never to raise one early. A check-in treats a due follow-up as reason
  enough to speak up rather than stay quiet, has the tools for it ready from its first step, and
  a check-in that says something arrives unread. At most 15, with the same leak rules as Memory.

Memory must not become a leak, since everyone who can open the page reads it. `remember` (and
`follow_up`) is
refused if the run has read any page that someone who can open the agent's page couldn't, and is
never offered when the run was started by another agent (a message or a sub-agent call), whose
prompt a model wrote. Someone acting with an agent whose page they can't open gets its
personality but not its memory.

### Watching for change

A watch lets an agent notice change and reach out about it. It names pages (with everything
under them), databases and teamspaces inside the agent's access, a cadence, and optionally what
to look out for ("tell me if a launch date slips").

- **What the agent sees.** Not "page X was edited", but what changed since it last looked: a
  block-level diff of each page against the version saved before its last look, with title
  changes; for rows, property changes ("Status: In progress → Blocked"), new rows and rows moved
  to Trash; each with who made it and when. Only what the agent's creator can open counts, inside
  its scope and outside excluded teamspaces; changes agents made don't count, and a page that
  only changed in formatting is dropped. The digest is capped and says how much was left out.
- **When.** *Soon* looks once edits have been quiet for a few minutes (one look per burst, and at
  most 8 an hour and 48 a day; past that it waits, losing nothing). *Hourly* and *daily* gather
  everything into one digest on the existing hourly cron. Nothing is read until something has
  changed.
- **Cost.** One small call to the fast model first decides whether anything is worth reaching
  out about. A no is recorded quietly and costs only that call; only a yes starts the agent,
  which gets the digest and the reason.
- **Reaching out.** The agent messages someone (into their conversation with it and their
  Inbox), comments on the changed page as itself, sends a notification, or acts in the
  workspace. "May message: people involved" lets it reach whoever made the change, a row's
  assignees and the page's creator, if they can open the page; the daily caps on messages to
  people still apply, and it sends one message per person per look. New watchers keep one
  continuing thread, so they remember what they already flagged.
- **"Keep an eye on this for me."** Easel Agent can set up a personal watcher from a chat: a
  private agent scoped to what it watches, that tells only the person who asked (up to 10 each).
  `list_watches` and `stop_watching` manage them, and the AI hub lists them under Watching with a
  Stop button. Pages a watcher reports on get a version saved, so its next look starts from what
  it last reported.

### Mentions

Easel Agent and any custom agent a person may use can be @-mentioned, from the same @ menu that
lists people.

**In a comment**, the agent reads the thread (with authors), the passage it is anchored to and
the page, as the person who mentioned it, and answers. Each agent's mention setting decides
where: in the thread (a reply shown as the agent, "for" the person who asked, who is told it's
there), privately (into that person's conversation with the agent, unread, with an Inbox note),
decide each time, or not at all. "Decide each time" replies in the thread unless the person asked
for privacy, or the answer drew on a page that someone else in the thread can't open, in which
case it goes private whatever the model chose: a thread reply is read by everyone on the page.

**In a page**, typing what the agent should do after its chip and pressing Enter (Shift+Enter
still breaks the line) starts it on that page, in a thread in the person's agent panel that shows
the run live. It is given the block it was called from and a few around it, works on the page
with its own cursor through the usual tools (so review mode and the person's own edit access
apply), and answers questions in the thread. The chip records that it was sent, shows working,
done or failed to its sender, and opens the thread.

Only a person starts a mention. A comment an agent wrote never triggers anything, whatever it
contains; a chip in a page runs only when the person who typed it sends it from their browser,
never because text containing "@Name" exists; agents' public replies have mentions stripped.
Each person can start 20 mention runs an hour, custom agents' daily caps still apply, and an
agent that can't answer (off, over budget, not yours to use, kept out of that teamspace) says so
in a short note rather than staying silent.

Agents can work together two ways. `call_agent` hands a task to another agent and waits for the
answer (a sub-agent: its own instructions, model and access, with its scope narrowed to what the
caller may also reach). The agent asked gets a conversation of its own ("Asked by Chief of
Staff: …"), owned by the person, linked from the step that asked ("Follow along" while it
works, "Open conversation" after), and listed in its Activity.

An agent chooses how to hand work over. `call_agent` waits in context for the answer: in a
conversation's object the reply parks and the object sleeps until it comes back (see "What it
costs to run"). `start_agent_task` starts the other agent and returns at once, so the caller
keeps working; up to four can be out. Their answers come back to the caller on their own: at its
next step while it is still working, framed as another agent's words; or, in a conversation's
object, through `/resume` into whatever state the reply is in: read at its next step while it
runs, kept with it while it is parked, and, once the reply has ended, as a new turn in the
conversation ("Researcher reported back", drawn as a section of the agent's work, not as the
person's message) so the agent picks it up. `collect_agent_results` waits for the ones still out
(the object parks for that too). A run with no conversation object (a schedule, a check-in) runs
the started agents alongside it in the same job, and waits for any still out before it ends.

A started agent and its caller can message each other while it works. The caller's
`message_agent_task` writes the message into the started agent's conversation (shown as "Message
from Easel Agent"), and the agent reads it at its next step. The started agent's `message_caller`
travels the same way its answer does: read at the caller's next step, kept while it sleeps, or a
new turn ("Message from Researcher") once the caller's reply is over. An open conversation looks
in every five seconds, from D1 only, while agents it started are still out (`agentsOut` on the
thread), and joins a woken turn live.

Following an agent another agent asked shows its steps and
thinking as they happen: the run writes a snapshot of its reply every two seconds (and once more
at the end of a burst), and its run row is reserved the moment it is asked, so the conversation
reads as working while it waits its turn in the queue. `message_agent` sends a message and moves on; the other agent runs when
the queue reaches it and may reply. `message_person` starts or continues a conversation with a
workspace member, which arrives in their agent panel and Inbox; replying runs the agent as them.

Agents talking to agents is the easiest way to spend a budget, so it is fenced in: a message
chain stops after four hops or when an agent appears in it twice; each agent has daily caps
(defaults: 20 runs started by messages, 10 messages to people, 3 to the same person, 24
check-ins), editable under Limits; a person can mute an agent; and an agent that is off, over
its caps, or in a workspace that is over budget neither sends nor receives.

### Connected tools

AI hub → Connected tools adds a remote MCP server (GitHub, Linear and Atlassian have guided
set-up; any other server by address) or a single HTTPS endpoint exposed as one tool, which is how
you give an agent custom code: the code runs on infrastructure you own, such as your own
Worker. Hosted MCP servers that only accept OAuth sign-in (Slack, Notion, Google Drive and
Sentry at the time of writing) cannot be added with a pasted token; use a server of your own
that fronts them. Addresses must be public https, checked on every request and redirect.

### Autofill

A text, select, multi-select, number, checkbox, date or URL property can fill itself in from the
rest of its row. The setting is the property's own `config.ai` (`src/ai/autofill.ts`). It is
set from a property's menu → Autofill, or made in one go from the new-property menu's "AI
autofill" (Summary, Keywords, Category, Sentiment, Translation, Custom), which creates the
property with the setting and opens its Autofill panel to fill the rows. Either way the server
requires the Database autofill switch and keeps only a well-formed setting.

| Kind | Writes | For |
|---|---|---|
| Summary | one or two sentences about the page | text |
| Keywords | up to five topics | multi-select, text |
| Categorise | the option that fits best | select, multi-select |
| Sentiment | positive, neutral or negative | select, text |
| Translation | the title and a one-line summary in a chosen language | text |
| Extract | one fact from the page: a date, an amount, a link, a yes or no | text, number, date, URL, checkbox, select |
| Custom | whatever your instruction says | all of the above |

"Fill all rows" always runs on the queue (see "Autofill and describing rows" below): the request
returns at once, the cells shimmer, and values cascade in as they are written. A handful of rows
(up to twelve) are refilled even if unchanged; a bigger fill skips rows that haven't changed since
they were last filled. "Update automatically"
refills a row a couple of minutes after it changes. The model reads the row's title, its other
properties and a capped slice of the page, and never the AI properties themselves, which is what
makes "has this row changed?" a stable question (`ai_autofill_state` holds a hash per AI
property, so filling one never makes another look out of date). Answers are checked before they
are written: a select only takes an existing option unless "Add new options" is on, matched
ignoring case, spacing and accents, so rows filled side by side share one new option rather than
each making their own; dates in common written forms and numbers such as "1,200" or "$40" are
normalised; anything that still doesn't fit is dropped.

In the formula editor, describing a formula returns one that has already been compiled with the
real parser and typechecker; a formula that does not compile is sent back to the model once with
the error, and never shown to the person. Asking what is wrong with a formula sends its current
compile error along with it.

### AI filters

In a view's Filter menu, a sentence such as "my open tasks due this week, most urgent first"
becomes ordinary filters and sorts the person can see and edit. The model is shown the data
source's properties with the operators each type allows, the option and status-group names, and
the relative dates the filter engine understands; its answer is mapped back onto real property
and option ids, and anything that doesn't fit (an unknown property, an operator the type doesn't
have, an option that doesn't exist) is dropped and listed rather than guessed. Only what the
sentence mentions is replaced, it is applied like a manual change, and Undo restores both
filters and sorts.

### Describe your database

The templates gallery offers "Describe your database": a sentence becomes a proposed database
(title, icon, typed properties with options, status groups, a first view, a few example rows)
shown in the same live preview the templates use, and refined by describing changes. The
proposal is an ordinary template spec, so creating it goes through the same builder and
permission checks as a template. Every field the model returns is validated, and the spec is
validated again when the browser sends it back to be created.

### Describe records

A database's New menu ("Describe with AI…"), the "or describe rows to add…" field beside an
ungrouped table's or list's "+ New" row, and a base table's Describe button take a sentence or
pasted notes and propose the records to add. In a database the field adds rows on Enter, written
on the queue while the field reads "Writing 3 rows…", with an Undo once they land; Shift+Enter
drafts them to look over first, and pasting several lines opens the full box with them, unsent. Records are checked against the target's fields before anything is
written: unknown fields are dropped, computed ones refused, selects only take options that
exist, and values that don't fit (a number, a date, a person, a link) become a note on that
record rather than a guess. The person ticks what to keep, can refine by typing
again, and creates up to 25 at once through the normal paths (automations, recompute, live
updates and notifications behave as for their own rows). One call to the fast model per draft,
billed as a helper; edit access and the Database autofill switch are required.

### Autofill and describing rows

Both run on the job queue, never in the request, so nobody's tab waits on a model, and both reach
everyone looking at the database the same way: in a few batched live updates to the database's
room, never one per row.

- **Server.** `handleAutofillJob` writes each row quietly and hands it to `rowBatcher`
  (`src/server/ai/live-rows.ts`), which publishes an `upsert` once six rows are waiting or 0.9s
  has passed, and a last one marked `done`. A hundred-row fill wakes the room's Durable Object a
  couple of dozen times, and not at all when nobody has the database open (`isRoomOccupied`).
  Describing rows (`ai_describe_rows`, `src/server/ai/describe-records-job.ts`) drafts (or takes
  the reviewed draft), creates the rows without publishing each, and sends them in one update.
  Every update carries `meta.ai` with the browser's `requestId` and who asked.
- **Browser.** `src/database/ai-activity.ts` holds what is in flight: cells waiting (a violet
  shimmer), values that just arrived (they drop in from above with a brief glow, each row a beat
  after the one above it), rows just described (they drop into the table the same way), and the
  "Writing N rows…" state of the describe field. `useAiLive` feeds it from the room, so everyone
  watching sees the cascade; only the asker gets the toast (and Undo for described rows).
  Anything that waits 90s without word stops shimmering and the rows are read again.
- **Queue timing.** The consumer's `max_batch_timeout` is 2s, so a quiet queue starts a fill
  within a couple of seconds.

A base's described records take the same route. The job opens the base as whoever asked
(`openBaseAs`, their access checked again when it runs), creates the records through
`createAndEmit` with `silent` (automations and recompute still run; the per-write room update
doesn't), then publishes one `upsert` to the base's room with the new records and `meta.ai`.
The grid reads them in, `useBaseAiLive` (`src/bases/ui/ai-live.ts`) drops them in one after
another, and the Describe button shows "Writing N records…" until they land.

## Understanding a page

**Summarise changes**, in page history, explains what changed between the version on screen and
the one before it. The model is sent a compact list of added, removed and edited blocks (with
before and after text, capped), never two whole pages; identical versions and formatting-only
changes are answered without a model call.

**Summarise thread**, on a comment thread of four or more comments, says what was raised, what
was decided, what is still open and who is waiting on whom. The thread is loaded on the server
from what is on the page, and the summary is shown, not saved as a comment.

Both need view access to the page, as history and comments do; guests get them only on pages
they can edit, as with the writing tools.

## Grafana queries

Each query in a Grafana block can be described ("95th percentile latency by route") or changed
("split by status code"). The model sees the data source's real metric names, cut down to those
that match the request, and the label names of the closest few, read through the same cached
Grafana paths the query builder's autocomplete uses. Nothing unchecked is shown: a query that
names a metric the data source doesn't have, or that Grafana rejects when it is run once as an
instant query, goes back to the model with the reason, once. The answer lands in the builder
when the builder can show it, otherwise as code, with Undo.

## Setting it up

```bash
npx wrangler secret put OPENROUTER_API_KEY     # https://openrouter.ai/keys
pnpm db:migrate:remote                          # applies 0023_ai to 0028_comment_agent_author
pnpm run deploy
```

That is everything: one secret, six migrations (all additive: new tables, a column on
`comments` for replies agents write, and indexes on tables that are themselves new), and one
Durable Object class, `AgentRun` (bound as `AGENT_RUN` in `wrangler.jsonc`), which holds a
conversation's live run so the panel can reconnect to it. No new queues or cron triggers. Apply the migrations before the
deploy; the previous Worker ignores the new tables, so the order is safe to roll back from.

Then, as a platform admin: Admin console → AI, check the key shows as working, open a workspace,
turn AI on, pick its models and set a budget. The workspace's admins take it from there in
Settings → AI.

To turn AI off everywhere without touching any workspace's settings, use the platform switch in
Admin console → AI. To remove it entirely, delete the secret.

## Developing without a key

```bash
pnpm ai:mock          # a stand-in for OpenRouter on :8790
```

and in `.dev.vars`:

```
OPENROUTER_API_KEY=mock-key
OPENROUTER_BASE_URL=http://127.0.0.1:8790/api/v1
```

The mock (`scripts/mock-openrouter.ts`) serves the real model list when it can reach OpenRouter
and a built-in one when it cannot, and answers chat completions (streamed or not, with tool calls
and JSON mode) and image requests with canned replies of the right shape, including usage and
cost, so metering and budgets can be exercised. Put `[[error]]`, `[[429]]`, `[[slow]]`, `[[long]]`,
`[[quiet]]` (a check-in with nothing to say), `[[leak]]` (a tool call written out as text) or
`[[tool:NAME {"arg":1}]]` in a prompt to steer it.

## Where things are

| | |
|---|---|
| `src/ai/` | shared types, model helpers, the browser's `useAi()`, the stream reader, autofill settings |
| `src/server/ai/openrouter.ts` | the only provider client |
| `src/server/ai/config.ts` | grants, settings, `requireAi`, model choice |
| `src/server/ai/usage.ts`, `complete.ts`, `catalog.ts`, `secrets.ts` | metering, single-shot generation and streaming, the catalog, sealed credentials |
| `src/server/ai/agent/` | the agent loop and its built-in tools |
| `src/server/ai/agents/`, `connections/`, `mcp/` | custom agents and their triggers, connected tools, the MCP client |
| `src/server/ai/autofill.ts`, `formula-help.ts`, `view-filter.ts`, `database-draft*.ts` | databases |
| `src/server/ai/writing.ts`, `images.ts`, `summaries.ts`, `promql-help.ts` | the editor, history, comments and Grafana blocks |
| `src/ui/ai/` | the mark, the prompt box, the markdown renderer, the model picker, and each feature's interface |
| `src/ui/styles/ai.css`, `--ai*` in `src/ui/tokens.css` | the look and motion every AI surface shares |
| `drizzle/0023_ai.sql` onward | `workspace_ai`, `ai_usage_daily`, `ai_threads`, `ai_messages`, `ai_runs`, `ai_actions`, `ai_agents`, `ai_skills`, `ai_connections`, `ai_autofill_state` |

Usage rows are kept for 400 days and activity rows for 180.
