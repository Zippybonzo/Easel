import DOMPurify from "dompurify";

/**
 * Sender HTML is the least trusted thing in the app. It is cleaned here, then rendered in a
 * sandboxed iframe with its own CSP (message-body.tsx), so a miss in either is not enough.
 * Remote images are held back until the reader says so: a tracking pixel is how a sender learns
 * you opened the mail.
 */

let allowImages = false;
let blockedCount = 0;
let cidMap: Record<string, string> = {};
let hooked = false;

function hook(): void {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    if (!el.tagName) return;
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer nofollow");
    }
    if (el.tagName === "IMG") {
      const src = el.getAttribute("src") ?? "";
      const cid = /^cid:(.+)$/i.exec(src)?.[1];
      if (cid) {
        const mapped = cidMap[cid.replace(/^<|>$/g, "")];
        if (mapped) el.setAttribute("src", mapped);
        else el.removeAttribute("src");
      } else if (/^(https?:)?\/\//i.test(src) && !allowImages) {
        el.setAttribute("data-blocked-src", src);
        el.removeAttribute("src");
        blockedCount++;
      }
      el.removeAttribute("srcset");
    }
    const style = el.getAttribute("style");
    if (style && /url\s*\(/i.test(style)) {
      if (!allowImages) blockedCount++;
      el.setAttribute("style", style.replace(/url\s*\([^)]*\)/gi, "none"));
    }
    if (el.getAttribute("background") && !allowImages) el.removeAttribute("background");
  });
}

export type PreparedHtml = { html: string; blockedImages: number; hasQuote: boolean };

/** `cids` maps an inline image's Content-ID to a URL we can serve it from. */
export function prepareEmailHtml(
  html: string,
  options: { allowImages: boolean; cids?: Record<string, string> },
): PreparedHtml {
  if (typeof window === "undefined") return { html: "", blockedImages: 0, hasQuote: false };
  hook();
  allowImages = options.allowImages;
  blockedCount = 0;
  cidMap = options.cids ?? {};
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: [
      "script",
      "form",
      "input",
      "button",
      "select",
      "textarea",
      "iframe",
      "frame",
      "object",
      "embed",
      "link",
      "meta",
      "base",
      "audio",
      "video",
    ],
    FORBID_ATTR: ["srcset", "formaction", "ping"],
    ADD_ATTR: ["target"],
    ALLOW_DATA_ATTR: false,
  }) as DocumentFragment;
  const host = document.createElement("div");
  host.appendChild(fragment);
  const quotes = host.querySelectorAll(
    ".gmail_quote, blockquote[type=cite], .yahoo_quoted, #divRplyFwdMsg, .easel-quote",
  );
  for (const q of quotes) q.classList.add("easel-quote");
  return { html: host.innerHTML, blockedImages: blockedCount, hasQuote: quotes.length > 0 };
}

/**
 * Where a plain-text reply starts repeating the mail it answers: the "On … wrote:" line (or the
 * first ">" line) from which everything to the end is quoted. -1 when there's nothing to fold,
 * including a message that is all quote, or one answered in between the quoted lines.
 */
export function quoteStart(lines: string[]): number {
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line.startsWith(">")) start = i;
    else if (line) break;
  }
  if (start === lines.length) return -1;
  let above = start - 1;
  while (above >= 0 && !lines[above]!.trim()) above--;
  if (above >= 0 && /\bwrote:$/.test(lines[above]!.trim())) {
    start = above;
    // Gmail wraps a long attribution over two lines.
    const wrapped = !/^On\b/.test(lines[start]!.trim());
    if (wrapped && /^On\b/.test(lines[start - 1]?.trim() ?? "")) start--;
  }
  return lines.slice(0, start).some((l) => l.trim()) ? start : -1;
}

/** Plain-text mail as safe HTML: escaped, links made clickable, line breaks kept. */
export function textToHtml(text: string): string {
  const esc = (s: string) =>
    s.replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
    );
  const html = (lines: string[]) =>
    esc(lines.join("\n"))
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)"'])/g, '<a href="$1">$1</a>')
      .replace(/\n/g, "<br>");
  const lines = text.split(/\r?\n/);
  const at = quoteStart(lines);
  if (at === -1) return html(lines);
  // The blank lines above the fold would only push the "•••" button down.
  const shown = lines.slice(0, at);
  while (shown.length && !shown[shown.length - 1]!.trim()) shown.pop();
  return `${html(shown)}<div class="easel-quote">${html(lines.slice(at))}</div>`;
}
