# Easel for Raycast

Search your Easel workspace, make pages and talk to Easel Agent from Raycast.

| Command | What it does |
| --- | --- |
| **Search Easel** | Recent pages and favourites before you type, then Easel's own search (typo-tolerant), narrowed to pages, rows, databases or bases from the dropdown. Opens in Easel Desktop or your browser; copies links; ⌘⇧F opens Easel's full search screen; ⌘N makes a page called what you typed. |
| **New Easel Page** | Makes a private page, titled if you give one, and opens it. |
| **Ask Easel Agent** | Asks Easel Agent and streams the answer, with sources and anything it made. Ask follow-ups in place; ⌘⏎ carries the same conversation on in Easel. |
| **New Easel Agent Chat** | Opens a fresh Easel Agent chat in Easel. |

**Search Easel** also works as a fallback command: in Raycast's settings, under Extensions → Easel,
turn it on as a fallback, and anything you type in Raycast's root search can be searched in
Easel with one ⏎. Give it a hotkey or an alias (say `e`) to get there faster.

## Setup

1. In Easel, open **Settings → Developer** and make a personal token. Give it the **write**
   scope if you want to make pages and use Easel Agent.
2. Install the extension (below). Raycast asks for your server's address and the token the
   first time you run a command.

“Open in” chooses between Easel Desktop (through its `easel://` links, when it's installed) and
the browser.

## Install

Raycast loads extensions from source in development mode, and keeps them after you stop:

```bash
cd apps/raycast
pnpm install
pnpm dev
```

## Easel Desktop's links

The desktop app answers these, so you can also drive it from Shortcuts, Alfred or a script:

| Link | Opens |
| --- | --- |
| `easel://open?path=/<pageId>` | A page (or any in-app path) in a new tab |
| `easel://new-page` | A new page in the workspace on screen |
| `easel://search` | Quick find |
| `easel://agent` | A new Easel Agent chat |
| `easel://agent?thread=<id>` | An Easel Agent conversation |
