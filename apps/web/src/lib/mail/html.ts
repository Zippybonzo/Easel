/**
 * Block JSON → email. Pure string work (no DOM, no server imports) so it runs in the browser,
 * in the Worker that sends mail, and in tests.
 *
 * Mail clients throw away <style>, classes and CSS variables, so every rule is inline and every
 * colour is a literal. Nothing forces a white page behind the message: text takes the reader's
 * own colour, and any surface that carries a tint (callouts, highlights, code) sets its own text
 * colour too, so it stays readable when a client inverts the page for dark mode.
 */

type Json = Record<string, any>;

export type EmailOptions = {
  /** Appended after the body, below a gap. Block JSON. */
  signature?: unknown[] | null;
  /** The message being replied to, shown under an attribution line. `html` must be safe. */
  quoted?: { html: string; text: string; attribution: string } | null;
  /** Resolves site-relative image and link URLs (an uploaded file's `/api/...`). */
  origin?: string | null;
};

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif,'Apple Color Emoji','Segoe UI Emoji'";
const MONO = "SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";
const INK = "#37352f";
const MUTED = "#787774";
const RULE = "#d3d1cb";

/** Literal versions of the app's --color-text-* and --color-bg-* tokens (light theme). */
const TEXT_COLOR: Record<string, string> = {
  gray: "#787774",
  brown: "#9f6b53",
  orange: "#d9730d",
  yellow: "#cb912f",
  green: "#448361",
  blue: "#337ea9",
  purple: "#9065b0",
  pink: "#c14c8a",
  red: "#d44c47",
};
const BG_COLOR: Record<string, string> = {
  gray: "#f1f1ef",
  brown: "#f4eeee",
  orange: "#fbecdd",
  yellow: "#fbf3db",
  green: "#edf3ec",
  blue: "#e7f3f8",
  purple: "#f6f3f9",
  pink: "#faf1f5",
  red: "#fdebec",
};

export const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** Only links a reader's mail client can safely follow. Relative ones need an origin. */
export function safeUrl(raw: unknown, origin?: string | null): string {
  // Browsers ignore control characters and spaces inside a scheme, so "java\tscript:" must not
  // slip through: take them all out before looking at it.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
  const value = String(raw ?? "").replace(/[\u0000-\u0020\u007f]+/g, "");
  if (!value) return "";
  if (/^(https?:|mailto:|tel:)/i.test(value)) return value;
  if (value.startsWith("//")) return "";
  if (value.startsWith("/") && origin) return `${origin.replace(/\/+$/, "")}${value}`;
  return "";
}

/** Images: https, a data: image we embedded, or a cid: part we attach. */
export function safeImageUrl(raw: unknown, origin?: string | null): string {
  const value = String(raw ?? "").trim();
  if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  if (/^cid:[^\s"'<>]+$/i.test(value)) return value;
  if (/^https:/i.test(value) && safeUrl(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//") && origin) return safeUrl(value, origin);
  return "";
}

// ── Inline ────────────────────────────────────────────────────────────────────────────────

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null;

function inlineHtml(content: unknown, origin?: string | null): string {
  if (content == null) return "";
  if (typeof content === "string") return escapeHtml(content).replace(/\n/g, "<br>");
  if (Array.isArray(content)) return content.map((c) => inlineHtml(c, origin)).join("");
  if (!isObject(content)) return "";
  if (content.type === "link") {
    const href = safeUrl(content.href, origin);
    const label = inlineHtml(content.content, origin);
    return href
      ? `<a href="${escapeHtml(href)}" style="color:#2383e2;text-decoration:underline">${label}</a>`
      : label;
  }
  if (content.type === "mention") return escapeHtml(mentionLabel(content.props));
  if (content.type === "inlineEquation")
    return codeSpan(escapeHtml(String(content.props?.latex ?? "")));
  if (content.type !== "text") return inlineHtml(content.content, origin);

  let html = escapeHtml(String(content.text ?? "")).replace(/\n/g, "<br>");
  const s: Json = isObject(content.styles) ? content.styles : {};
  if (s.code) html = codeSpan(html);
  if (s.bold) html = `<strong>${html}</strong>`;
  if (s.italic) html = `<em>${html}</em>`;
  if (s.underline) html = `<u>${html}</u>`;
  if (s.strike) html = `<s>${html}</s>`;
  const color = TEXT_COLOR[String(s.textColor)];
  const background = BG_COLOR[String(s.backgroundColor)];
  if (color || background)
    html = `<span style="${background ? `background-color:${background};color:${color ?? INK};` : `color:${color};`}">${html}</span>`;
  return html;
}

const codeSpan = (html: string) =>
  `<code style="font-family:${MONO};font-size:0.9em;background-color:#f1f1ef;color:${INK};padding:1px 4px;border-radius:3px">${html}</code>`;

function mentionLabel(props: unknown): string {
  const p = isObject(props) ? props : {};
  const name = String(p.name ?? p.title ?? p.label ?? p.text ?? "");
  return name ? `@${name.replace(/^@/, "")}` : "";
}

function inlineText(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineText).join("");
  if (!isObject(content)) return "";
  if (content.type === "text") return String(content.text ?? "");
  if (content.type === "link") return inlineText(content.content);
  if (content.type === "mention") return mentionLabel(content.props);
  if (content.type === "inlineEquation") return String(content.props?.latex ?? "");
  return inlineText(content.content);
}

/** Links keep their address in plain text: "text (https://…)". */
function inlineMarkdown(content: unknown, origin?: string | null): string {
  if (Array.isArray(content)) return content.map((c) => inlineMarkdown(c, origin)).join("");
  if (isObject(content) && content.type === "link") {
    const label = inlineText(content.content);
    const href = safeUrl(content.href, origin);
    if (!href) return label;
    const bare = href.replace(/^mailto:/i, "");
    return label.trim() === href || label.trim() === bare ? label : `${label} (${href})`;
  }
  return inlineText(content);
}

// ── Blocks ────────────────────────────────────────────────────────────────────────────────

const LIST = new Set(["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);

const asBlocks = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);

function blockStyle(block: Json, extra = ""): string {
  const p: Json = isObject(block.props) ? block.props : {};
  let css = "";
  const align = String(p.textAlignment ?? "");
  if (["center", "right", "justify"].includes(align)) css += `text-align:${align};`;
  const color = TEXT_COLOR[String(p.textColor)];
  if (color) css += `color:${color};`;
  const bg = BG_COLOR[String(p.backgroundColor)];
  if (bg)
    css += `background-color:${bg};${color ? "" : `color:${INK};`}padding:2px 6px;border-radius:4px;`;
  return css + extra;
}

const attr = (css: string) => (css ? ` style="${escapeHtml(css)}"` : "");

function children(block: Json, ctx: Ctx, indent = true): string {
  const kids = asBlocks(block.children);
  if (!kids.length) return "";
  const inner = renderBlocks(kids, ctx);
  return indent ? `<div style="margin-left:24px">${inner}</div>` : inner;
}

type Ctx = { origin: string | null };

const HEADING_SIZE = ["1.7em", "1.4em", "1.2em"];

function renderBlocks(blocks: Json[], ctx: Ctx): string {
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.type === "bulletListItem" || block.type === "numberedListItem") {
      const type = block.type;
      const run: Json[] = [];
      while (i < blocks.length && blocks[i]!.type === type) run.push(blocks[i++]!);
      i--;
      out.push(renderList(run, type, ctx));
      continue;
    }
    out.push(renderBlock(block, ctx));
  }
  return out.join("");
}

function renderList(items: Json[], type: string, ctx: Ctx): string {
  const tag = type === "numberedListItem" ? "ol" : "ul";
  const start = Number(items[0]?.props?.start);
  const startAttr = tag === "ol" && Number.isFinite(start) && start > 1 ? ` start="${start}"` : "";
  const lis = items.map((item) => {
    const inner = inlineHtml(item.content, ctx.origin);
    const kids = asBlocks(item.children);
    const nested = kids.length ? renderBlocks(kids, ctx) : "";
    return `<li${attr(blockStyle(item, "margin:2px 0;"))}>${inner}${nested}</li>`;
  });
  return `<${tag}${startAttr} style="margin:4px 0;padding-left:24px">${lis.join("")}</${tag}>`;
}

function renderTable(block: Json, ctx: Ctx): string {
  const content = isObject(block.content) ? block.content : {};
  const rows: Json[] = Array.isArray(content.rows) ? content.rows : [];
  const headerRows = Number(content.headerRows ?? 0) || 0;
  const headerCols = Number(content.headerCols ?? 0) || 0;
  const cell = (c: unknown, r: number, col: number) => {
    const isCell = isObject(c) && c.type === "tableCell";
    const inline = isCell ? (c as Json).content : c;
    const props: Json = isCell && isObject((c as Json).props) ? (c as Json).props : {};
    const head = r < headerRows || col < headerCols;
    const bg = BG_COLOR[String(props.backgroundColor)] ?? (head ? "#f7f6f3" : "");
    const color = TEXT_COLOR[String(props.textColor)];
    const css = `border:1px solid ${RULE};padding:6px 10px;vertical-align:top;${head ? "font-weight:600;" : ""}${bg ? `background-color:${bg};color:${color ?? INK};` : color ? `color:${color};` : ""}`;
    const span = (n: unknown, name: string) =>
      Number(n) > 1 ? ` ${name}="${Math.floor(Number(n))}"` : "";
    return `<${head ? "th" : "td"}${span(props.colspan, "colspan")}${span(props.rowspan, "rowspan")} style="${css}text-align:left">${inlineHtml(inline, ctx.origin)}</${head ? "th" : "td"}>`;
  };
  const body = rows
    .map((row, r) => {
      const cells: unknown[] = Array.isArray(row?.cells) ? row.cells : [];
      return `<tr>${cells.map((c, col) => cell(c, r, col)).join("")}</tr>`;
    })
    .join("");
  return `<table style="border-collapse:collapse;margin:8px 0;max-width:100%">${body}</table>`;
}

function linkBlock(block: Json, ctx: Ctx): string {
  const p: Json = isObject(block.props) ? block.props : {};
  const href = safeUrl(p.url, ctx.origin);
  const label = String(p.name || p.title || p.caption || p.url || "").trim();
  if (!href) return label ? paragraph(escapeHtml(label), "") : "";
  return paragraph(
    `<a href="${escapeHtml(href)}" style="color:#2383e2;text-decoration:underline">${escapeHtml(label || href)}</a>`,
    "",
  );
}

const paragraph = (inner: string, css: string) =>
  `<div style="margin:4px 0;${css}">${inner === "" ? "<br>" : inner}</div>`;

function renderBlock(block: Json, ctx: Ctx): string {
  const p: Json = isObject(block.props) ? block.props : {};
  const inner = () => inlineHtml(block.content, ctx.origin);
  switch (block.type) {
    case "heading":
    case "toggleHeading": {
      const level = Math.min(3, Math.max(1, Number(p.level) || 1));
      return `<h${level}${attr(blockStyle(block, `font-size:${HEADING_SIZE[level - 1]};font-weight:600;line-height:1.3;margin:${level === 1 ? 20 : 14}px 0 4px;`))}>${inner()}</h${level}>${children(block, ctx)}`;
    }
    case "quote":
      return `<blockquote${attr(blockStyle(block, `margin:6px 0;padding:2px 0 2px 14px;border-left:3px solid ${INK};`))}>${inner()}${children(block, ctx, false)}</blockquote>`;
    case "callout": {
      const bg = BG_COLOR[String(p.color)] ?? BG_COLOR.gray!;
      const icon = String(p.icon ?? "").trim();
      return `<div style="margin:8px 0;padding:12px 14px;border-radius:6px;background-color:${bg};color:${INK}">${icon ? `<span style="margin-right:8px">${escapeHtml(icon)}</span>` : ""}${inner()}${children(block, ctx, false)}</div>`;
    }
    case "codeBlock":
      return `<pre style="margin:8px 0;padding:12px 14px;border-radius:6px;background-color:#f7f6f3;color:${INK};font-family:${MONO};font-size:13px;line-height:1.5;white-space:pre-wrap;word-break:break-word">${escapeHtml(inlineText(block.content))}</pre>`;
    case "divider":
    case "pageBreak":
      return `<hr style="border:none;border-top:1px solid ${RULE};margin:16px 0">`;
    case "checkListItem": {
      const done = p.checked === true || p.checked === "true";
      return `<div${attr(blockStyle(block, "margin:3px 0;"))}><span style="margin-right:6px">${done ? "&#9745;" : "&#9744;"}</span>${done ? `<s style="color:${MUTED}">${inner()}</s>` : inner()}</div>${children(block, ctx)}`;
    }
    case "toggleListItem":
      return `<div${attr(blockStyle(block, "margin:3px 0;"))}><span style="margin-right:6px">&#9662;</span>${inner()}</div>${children(block, ctx)}`;
    case "image": {
      const src = safeImageUrl(p.url, ctx.origin);
      if (!src) return linkBlock(block, ctx);
      const width = Number(p.previewWidth);
      const widthAttr = Number.isFinite(width) && width > 0 ? ` width="${Math.round(width)}"` : "";
      const caption = String(p.caption ?? "").trim();
      const alt = escapeHtml(String(p.name || caption || "Image"));
      return `<div style="margin:8px 0"><img src="${escapeHtml(src)}" alt="${alt}"${widthAttr} style="display:block;max-width:100%;height:auto;border-radius:4px">${caption ? `<div style="font-size:13px;color:${MUTED};margin-top:4px">${escapeHtml(caption)}</div>` : ""}</div>`;
    }
    case "table":
      return renderTable(block, ctx);
    case "columnList": {
      const cols = asBlocks(block.children).filter((c) => c.type === "column");
      if (!cols.length) return children(block, ctx, false);
      const cells = cols
        .map(
          (c) =>
            `<td valign="top" style="vertical-align:top;padding:0 10px">${renderBlocks(asBlocks(c.children), ctx)}</td>`,
        )
        .join("");
      return `<table role="presentation" width="100%" style="border-collapse:collapse;table-layout:fixed;margin:4px 0"><tr>${cells}</tr></table>`;
    }
    case "column":
      return children(block, ctx, false);
    case "file":
    case "video":
    case "audio":
    case "pdf":
    case "bookmark":
    case "embed":
      return linkBlock(block, ctx);
    case "bulletListItem":
    case "numberedListItem":
      return renderList([block], block.type, ctx);
    default: {
      if (LIST.has(block.type)) return "";
      if (block.content == null && !asBlocks(block.children).length) return "";
      return `${paragraph(inner(), blockStyle(block))}${children(block, ctx)}`;
    }
  }
}

// ── Plain text ────────────────────────────────────────────────────────────────────────────

function textBlocks(blocks: Json[], ctx: Ctx, depth: number): string[] {
  const lines: string[] = [];
  const pad = "  ".repeat(depth);
  let number = 0;
  for (const block of blocks) {
    const p: Json = isObject(block.props) ? block.props : {};
    const text = inlineMarkdown(block.content, ctx.origin);
    number = block.type === "numberedListItem" ? number + 1 : 0;
    const kids = () => textBlocks(asBlocks(block.children), ctx, depth + 1);
    switch (block.type) {
      case "heading":
      case "toggleHeading":
        lines.push(
          `${pad}${"#".repeat(Math.min(3, Math.max(1, Number(p.level) || 1)))} ${text}`,
          ...kids(),
        );
        break;
      case "bulletListItem":
      case "toggleListItem":
        lines.push(`${pad}- ${text}`, ...kids());
        break;
      case "numberedListItem":
        lines.push(`${pad}${number}. ${text}`, ...kids());
        break;
      case "checkListItem":
        lines.push(
          `${pad}[${p.checked === true || p.checked === "true" ? "x" : " "}] ${text}`,
          ...kids(),
        );
        break;
      case "quote":
        lines.push(...`${text}`.split("\n").map((l) => `${pad}> ${l}`), ...kids());
        break;
      case "callout":
        lines.push(`${pad}${String(p.icon ?? "").trim()} ${text}`.trimEnd(), ...kids());
        break;
      case "codeBlock":
        lines.push(
          ...inlineText(block.content)
            .split("\n")
            .map((l) => `${pad}    ${l}`),
        );
        break;
      case "divider":
      case "pageBreak":
        lines.push(`${pad}---`);
        break;
      case "table": {
        const rows: Json[] = Array.isArray(block.content?.rows) ? block.content.rows : [];
        for (const row of rows) {
          const cells: unknown[] = Array.isArray(row?.cells) ? row.cells : [];
          lines.push(
            `${pad}| ${cells.map((c) => inlineText(isObject(c) && c.type === "tableCell" ? c.content : c)).join(" | ")} |`,
          );
        }
        break;
      }
      case "image":
      case "file":
      case "video":
      case "audio":
      case "pdf":
      case "bookmark":
      case "embed": {
        const href = safeUrl(p.url, ctx.origin) || safeImageUrl(p.url, ctx.origin);
        const label = String(p.name || p.caption || p.title || "").trim();
        if (href && !href.startsWith("data:") && !href.startsWith("cid:"))
          lines.push(`${pad}${label ? `${label} (${href})` : href}`);
        else if (label) lines.push(`${pad}${label}`);
        break;
      }
      case "columnList":
      case "column":
        lines.push(...textBlocks(asBlocks(block.children), ctx, depth));
        break;
      default:
        lines.push(`${pad}${text}`, ...kids());
    }
  }
  return lines;
}

const squash = (lines: string[]) =>
  lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// ── Public ────────────────────────────────────────────────────────────────────────────────

export function blocksToEmail(
  blocks: unknown[],
  opts: EmailOptions = {},
): { html: string; text: string } {
  const ctx: Ctx = { origin: opts.origin ?? null };
  const body = asBlocks(blocks);
  const signature = asBlocks(opts.signature);
  let html = renderBlocks(body, ctx);
  let text = squash(textBlocks(body, ctx, 0));

  if (signature.length && !isEmptyBlocks(signature)) {
    html += `<div style="margin-top:20px">${renderBlocks(signature, ctx)}</div>`;
    text += `${text ? "\n\n" : ""}-- \n${squash(textBlocks(signature, ctx, 0))}`;
  }
  if (opts.quoted) {
    const q = opts.quoted;
    html += `<div style="margin-top:20px;font-size:13px;color:${MUTED}">${escapeHtml(q.attribution)}</div><blockquote style="margin:6px 0 0;padding-left:12px;border-left:2px solid ${RULE}">${q.html}</blockquote>`;
    text += `${text ? "\n\n" : ""}${q.attribution}\n${q.text
      .split("\n")
      .map((l) => (l ? `> ${l}` : ">"))
      .join("\n")}`;
  }
  return {
    html: `<div style="font-family:${FONT};font-size:15px;line-height:1.5">${html}</div>`,
    text,
  };
}

/** The words in the blocks, one line per block, with no markup: for snippets and previews. */
export function blocksPlainText(blocks: unknown): string {
  const lines: string[] = [];
  const walk = (list: unknown) => {
    for (const block of asBlocks(list)) {
      if (block.type === "table") {
        const rows: Json[] = Array.isArray(block.content?.rows) ? block.content.rows : [];
        for (const row of rows)
          lines.push(
            (Array.isArray(row?.cells) ? row.cells : [])
              .map((c: unknown) =>
                inlineText(isObject(c) && c.type === "tableCell" ? c.content : c),
              )
              .join(" "),
          );
      } else lines.push(inlineText(block.content));
      walk(block.children);
    }
  };
  walk(blocks);
  return lines
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

const MEDIA = new Set(["image", "file", "video", "audio", "pdf", "bookmark", "embed"]);

/** Nothing worth sending: no words, and no image or file either. */
export function isEmptyBlocks(blocks: unknown): boolean {
  const list = asBlocks(blocks);
  const hasContent = (block: Json): boolean => {
    if (MEDIA.has(block.type) && isObject(block.props) && String(block.props.url ?? "").trim())
      return true;
    if (block.type === "table") {
      const rows: Json[] = Array.isArray(block.content?.rows) ? block.content.rows : [];
      if (
        rows.some((r) =>
          (Array.isArray(r?.cells) ? r.cells : []).some(
            (c: unknown) =>
              inlineText(isObject(c) && c.type === "tableCell" ? c.content : c).trim() !== "",
          ),
        )
      )
        return true;
    } else if (inlineText(block.content).trim() !== "") return true;
    return asBlocks(block.children).some(hasContent);
  };
  return !list.some(hasContent);
}

const URL_AT = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}]/gi;

function textNodes(line: string): Json[] {
  const nodes: Json[] = [];
  let last = 0;
  for (const match of line.matchAll(URL_AT)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push({ type: "text", text: line.slice(last, start), styles: {} });
    nodes.push({
      type: "link",
      href: match[0],
      content: [{ type: "text", text: match[0], styles: {} }],
    });
    last = start + match[0].length;
  }
  if (last < line.length) nodes.push({ type: "text", text: line.slice(last), styles: {} });
  return nodes;
}

/** Paragraph blocks from plain text, one per line, with web addresses made into links. */
export function blocksFromPlainText(
  text: string,
  type: "paragraph" | "quote" = "paragraph",
): Json[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => ({ type, props: {}, content: textNodes(line), children: [] }));
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

/** Readable text from sender HTML, without a DOM. Layout becomes line breaks. */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre|table)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code =
          e[1]!.toLowerCase() === "x" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A forwarded or quoted message as editable blocks: the header lines, then its words as quotes. */
export function blocksFromHtmlQuote(
  message: { html: string | null; text: string | null },
  header: string[] = [],
): Json[] {
  const body = message.text?.trim() ? message.text : htmlToPlainText(message.html ?? "");
  return [
    ...header.map((line) => ({
      type: "paragraph",
      props: {},
      content: line ? [{ type: "text", text: line, styles: { textColor: "gray" } }] : [],
      children: [],
    })),
    ...blocksFromPlainText(body, "quote"),
  ];
}
