import { inlineToPlain, mergeRuns, textStyles } from "@/lib/rich-text";
import type { Block } from "./markdown";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function inlineToHtml(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return esc(content);
  if (Array.isArray(content)) return mergeRuns(content).map(inlineToHtml).join("");
  const n = content as any;
  if (n.type === "link")
    return `<a href="${esc(n.href ?? "")}" rel="noopener noreferrer">${inlineToHtml(n.content)}</a>`;
  if (n.type === "mention") return `<span class="mention">@${esc(n.props?.label ?? "")}</span>`;
  if (n.type === "inlineEquation") return `<code class="math">${esc(n.props?.latex ?? "")}</code>`;
  if (n.type !== "text") return inlineToHtml(n.content);
  let html = esc(String(n.text ?? ""));
  const s = textStyles(n.styles);
  if (s.code) html = `<code>${html}</code>`;
  if (s.bold) html = `<strong>${html}</strong>`;
  if (s.italic) html = `<em>${html}</em>`;
  if (s.underline) html = `<u>${html}</u>`;
  if (s.strike) html = `<s>${html}</s>`;
  if (s.textColor) html = `<span class="c-${esc(String(s.textColor))}">${html}</span>`;
  if (s.backgroundColor) html = `<span class="bg-${esc(String(s.backgroundColor))}">${html}</span>`;
  return html;
}

export function blocksToHtml(blocks: Block[]): string {
  const out: string[] = [];
  let listBuffer: { type: string; items: string[] } | null = null;

  const flush = () => {
    if (!listBuffer) return;
    const tag = listBuffer.type === "numberedListItem" ? "ol" : "ul";
    out.push(`<${tag}>${listBuffer.items.join("")}</${tag}>`);
    listBuffer = null;
  };

  for (const block of blocks ?? []) {
    const inner = inlineToHtml(block.content);
    const children = block.children?.length ? blocksToHtml(block.children) : "";
    if (
      ["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"].includes(block.type)
    ) {
      if (!listBuffer || listBuffer.type !== block.type) {
        flush();
        listBuffer = { type: block.type, items: [] };
      }
      const checkbox =
        block.type === "checkListItem"
          ? `<input type="checkbox" disabled ${block.props?.checked ? "checked" : ""}/> `
          : "";
      listBuffer.items.push(`<li>${checkbox}${inner}${children}</li>`);
      continue;
    }
    flush();
    switch (block.type) {
      case "heading":
      case "toggleHeading": {
        const level = Math.min(6, Number(block.props?.level ?? 1));
        out.push(`<h${level}>${inner}</h${level}>${children}`);
        break;
      }
      case "quote":
        out.push(`<blockquote>${inner}${children}</blockquote>`);
        break;
      case "callout": {
        const color = String(block.props?.color ?? "default");
        const iconName = String(block.props?.iconName ?? "");
        // An empty iconColor means the icon follows the callout's own colour.
        const iconColor = String(block.props?.iconColor ?? "") || color;
        // Lucide icons are React components, so the export carries the name
        // and colour and leaves the emoji in place as the visible fallback.
        const iconAttrs = iconName
          ? ` data-lucide="${esc(iconName)}" data-icon-color="${esc(iconColor)}"`
          : "";
        out.push(
          `<div class="callout" data-color="${esc(color)}"><span class="callout-icon"${iconAttrs}>${esc(String(block.props?.icon ?? "💡"))}</span><div>${inner}${children}</div></div>`,
        );
        break;
      }
      case "codeBlock":
        out.push(
          `<pre><code class="language-${esc(String(block.props?.language ?? "text"))}">${esc(inlineToPlain(block.content))}</code></pre>`,
        );
        break;
      case "divider":
        out.push("<hr/>");
        break;
      case "image":
        out.push(
          `<figure><img src="${esc(String(block.props?.url ?? ""))}" alt="${esc(String(block.props?.caption ?? ""))}"/>${block.props?.caption ? `<figcaption>${esc(String(block.props.caption))}</figcaption>` : ""}</figure>`,
        );
        break;
      case "video":
        out.push(`<video controls src="${esc(String(block.props?.url ?? ""))}"></video>`);
        break;
      case "audio":
        out.push(`<audio controls src="${esc(String(block.props?.url ?? ""))}"></audio>`);
        break;
      case "file":
        out.push(
          `<p><a href="${esc(String(block.props?.url ?? ""))}" download>${esc(String(block.props?.name ?? "File"))}</a></p>`,
        );
        break;
      case "bookmark":
        out.push(
          `<a class="bookmark" href="${esc(String(block.props?.url ?? ""))}"><span class="bookmark-title">${esc(String(block.props?.title ?? block.props?.url ?? ""))}</span><span class="bookmark-description">${esc(String(block.props?.description ?? ""))}</span></a>`,
        );
        break;
      case "embed":
        out.push(
          `<iframe src="${esc(String(block.props?.url ?? ""))}" height="${Number(block.props?.height ?? 400)}" loading="lazy"></iframe>`,
        );
        break;
      case "equation":
        out.push(`<div class="equation">${esc(String(block.props?.latex ?? ""))}</div>`);
        break;
      case "table":
        out.push(tableToHtml(block));
        break;
      case "columnList":
        out.push(
          `<div class="columns">${(block.children ?? [])
            .map((c) => `<div class="column">${blocksToHtml(c.children ?? [])}</div>`)
            .join("")}</div>`,
        );
        break;
      case "childPage":
      case "linkToPage":
      case "pageEmbed":
        out.push(
          `<p class="page-link"><a href="/${esc(String(block.props?.pageId ?? ""))}">${esc(String(block.props?.title ?? "Page"))}</a></p>`,
        );
        break;
      default:
        out.push(inner ? `<p>${inner}</p>${children}` : children || "<p></p>");
    }
  }
  flush();
  return out.join("\n");
}

export function pageToHtml(page: { title: string; blocks: Block[] }): string {
  return `<article><h1>${esc(page.title || "Untitled")}</h1>${blocksToHtml(page.blocks)}</article>`;
}

function tableToHtml(block: Block): string {
  const rows: any[] = block.content?.rows ?? [];
  if (!rows.length) return "";
  const cellHtml = (c: any) => inlineToHtml(Array.isArray(c) ? c : (c?.content ?? c));
  const header = rows[0];
  return `<table><thead><tr>${(header.cells ?? [])
    .map((c: any) => `<th>${cellHtml(c)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .slice(1)
    .map(
      (r: any) => `<tr>${(r.cells ?? []).map((c: any) => `<td>${cellHtml(c)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
}

export { esc };
