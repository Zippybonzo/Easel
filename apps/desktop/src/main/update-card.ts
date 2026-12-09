import { join } from "node:path";
import { BrowserWindow, type WebContents, screen } from "electron";
import {
  CHROME_CHANNELS,
  type ChromeState,
  type Theme,
  type UpdateCardAnchor,
} from "../shared/ipc";

/**
 * The update card: a small frameless window of its own, anchored under the title bar's update
 * pill. The chrome can't draw past the title bar (the tabs' pages sit over the rest of the
 * window), so the card is a child window that loads the chrome's page with `?card=update`.
 * It closes when it loses focus (a click elsewhere, or switching apps), on Escape, when its own
 * buttons say so, or when the window it belongs to hides or closes.
 */

/** The card's window is this wide; a margin on each side holds the card's shadow. */
const CARD_WIDTH = 336;
const SHADOW_MARGIN = 16;
const GAP = 4;
const MIN_HEIGHT = 96;
const MAX_HEIGHT = 480;
/**
 * Clicking the pill while the card is open first closes the card (the click takes focus away),
 * then the click itself arrives. Within this window after a close, a click doesn't reopen it.
 */
const REOPEN_GUARD_MS = 250;
/** If the card's page never reports its height, it's shown at its minimum after this long. */
const SHOW_FALLBACK_MS = 1500;

let card: BrowserWindow | null = null;
let detach: (() => void) | null = null;
let closedAt = 0;
let shown = false;
let fallback: NodeJS.Timeout | null = null;

export function isUpdateCardSender(sender: WebContents): boolean {
  return !!card && !card.isDestroyed() && sender === card.webContents;
}

/** Opens the card under the pill, or closes it when it's already open. */
export function toggleUpdateCard(parent: BrowserWindow, anchor: UpdateCardAnchor, theme: Theme) {
  if (card && !card.isDestroyed()) {
    closeUpdateCard();
    return;
  }
  if (Date.now() - closedAt < REOPEN_GUARD_MS) return;
  openCard(parent, anchor, theme);
}

function openCard(parent: BrowserWindow, anchor: UpdateCardAnchor, theme: Theme): void {
  const bounds = parent.getContentBounds();
  const wanted = {
    x: Math.round(bounds.x + anchor.right - CARD_WIDTH + SHADOW_MARGIN),
    y: Math.round(bounds.y + anchor.bottom + GAP - SHADOW_MARGIN),
    width: CARD_WIDTH,
    height: MIN_HEIGHT,
  };
  const area = screen.getDisplayMatching(wanted).workArea;
  const x = clamp(wanted.x, area.x + 8, area.x + area.width - CARD_WIDTH - 8);
  const y = clamp(wanted.y, area.y + 8, area.y + area.height - MIN_HEIGHT - 8);

  shown = false;
  const next = new BrowserWindow({
    parent,
    x,
    y,
    width: CARD_WIDTH,
    height: MIN_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, "../preload/chrome.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      additionalArguments: [`--easel-theme=${theme}`],
    },
  });
  card = next;

  // The card belongs to its window: it goes when that hides, minimises or closes.
  const goWithParent = () => closeUpdateCard();
  parent.on("closed", goWithParent);
  parent.on("hide", goWithParent);
  parent.on("minimize", goWithParent);
  next.on("blur", goWithParent);
  detach = () => {
    parent.removeListener("closed", goWithParent);
    parent.removeListener("hide", goWithParent);
    parent.removeListener("minimize", goWithParent);
  };

  fallback = setTimeout(showCard, SHOW_FALLBACK_MS);
  const page = process.env.ELECTRON_RENDERER_URL;
  const loaded = page
    ? next.loadURL(`${page}?card=update`)
    : next.loadFile(join(__dirname, "../renderer/index.html"), { query: { card: "update" } });
  loaded.catch(() => closeUpdateCard());
}

/** The card's page says how tall its content is; the window takes that height. */
export function resizeUpdateCard(height: number): void {
  if (!card || card.isDestroyed()) return;
  card.setContentSize(CARD_WIDTH, clamp(Math.ceil(height), MIN_HEIGHT, MAX_HEIGHT));
  showCard();
}

function showCard(): void {
  if (fallback) clearTimeout(fallback);
  fallback = null;
  if (shown || !card || card.isDestroyed()) return;
  shown = true;
  card.show();
  card.focus();
}

/** Closes the card: its buttons, Escape, losing focus, or the window it belongs to going away. */
export function closeUpdateCard(): void {
  closedAt = Date.now();
  if (fallback) clearTimeout(fallback);
  fallback = null;
  detach?.();
  detach = null;
  const open = card;
  card = null;
  if (open && !open.isDestroyed()) open.destroy();
}

/** Sends the card the same state the title bar gets. */
export function sendToUpdateCard(state: ChromeState): void {
  if (!card || card.isDestroyed()) return;
  card.webContents.send(CHROME_CHANNELS.state, state);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
