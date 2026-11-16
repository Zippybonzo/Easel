import { EMBED_SANDBOX, embedSource, providerName, providerOf } from "@/editor/embed-url";
import { mentionHref, mentionText } from "@/lib/block-schema";
import { parseConfig, runnableQueries } from "@/lib/grafana/config";
import { inlineToPlain, mergeRuns, textStyles } from "@/lib/rich-text";
import { sceneToSvg } from "@/lib/whiteboard/render";
import { agentLine } from "./agents";
import { type Block, tabTitle } from "./markdown";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function safeHref(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value.startsWith("/") || value.startsWith("#")) return value;
  return /^(https?:|mailto:)/i.test(value) ? value : "";
}

export function inlineToHtml(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return esc(content);
  if (Array.isArray(content)) return mergeRuns(content).map(inlineToHtml).join("");
  const n = content as any;
  if (n.type === "link")
    return `<a href="${esc(safeHref(n.href))}" rel="noopener noreferrer">${inlineToHtml(n.content)}</a>`;
  if (n.type === "mention") {
    const href = mentionHref(n.props);
    const kind = esc(String(n.props?.kind ?? "user"));
    const label = esc(mentionText(n.props));
    const reminder = n.props?.reminder ? ` data-reminder="${esc(String(n.props.reminder))}"` : "";
    return href
      ? `<a class="mention mention-${kind}" href="${esc(safeHref(href))}">${label}</a>`
      : `<span class="mention mention-${kind}"${reminder}>${label}</span>`;
  }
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
      case "codeBlock": {
        const code = `<pre><code class="language-${esc(String(block.props?.language ?? "text"))}">${esc(inlineToPlain(block.content))}</code></pre>`;
        const caption = String(block.props?.caption ?? "");
        out.push(
          caption
            ? `<figure class="code">${code}<figcaption>${esc(caption)}</figcaption></figure>`
            : code,
        );
        break;
      }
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
          `<a class="bookmark" href="${esc(safeHref(block.props?.url))}"><span class="bookmark-title">${esc(String(block.props?.title ?? block.props?.url ?? ""))}</span><span class="bookmark-description">${esc(String(block.props?.description ?? ""))}</span></a>`,
        );
        break;
      case "embed": {
        const url = String(block.props?.url ?? "");
        const src = embedSource(url);
        const name = providerName(block.props?.provider || providerOf(url));
        const height = Math.max(80, Math.min(2000, Number(block.props?.height) || 420));
        const width = Number(block.props?.previewWidth) || 0;
        const caption = String(block.props?.caption ?? "");
        const label = caption || (name === "Embed" ? url : name);
        out.push(
          src
            ? `<figure class="embed"><iframe src="${esc(src)}" title="${esc(name === "Embed" ? url : name)}" height="${height}"${width ? ` width="${width}"` : ""} loading="lazy" sandbox="${EMBED_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><figcaption><a href="${esc(safeHref(url))}">${esc(label)}</a></figcaption></figure>`
            : safeHref(url)
              ? `<p><a href="${esc(safeHref(url))}">${esc(caption || url)}</a></p>`
              : "",
        );
        break;
      }
      case "pdf": {
        const url = safeHref(block.props?.url);
        const caption = String(block.props?.caption ?? "");
        if (url)
          out.push(
            `<figure class="pdf"><a href="${esc(url)}">${esc(String(block.props?.name || "PDF"))}</a>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`,
          );
        break;
      }
      case "button":
        out.push(
          `<p><span class="button">${esc(String(block.props?.label || "Button"))}</span></p>`,
        );
        break;
      case "syncedBlock":
        out.push(`<div class="synced-block">${children}</div>`);
        break;
      case "aiBlock":
        out.push(`<div class="ai-block">${children}</div>`);
        break;
      case "aiImage":
        if (block.props?.url)
          out.push(
            `<figure><img src="${esc(String(block.props.url))}" alt="${esc(String(block.props?.prompt ?? block.props?.name ?? ""))}"/></figure>`,
          );
        break;
      case "agentEmbed":
        out.push(`<p class="agent-embed">${esc(agentLine(block))}</p>`);
        break;
      case "linkedBase":
        out.push(
          block.props?.baseId
            ? `<p class="database"><a href="/${esc(String(block.props.baseId))}">Base view</a></p>`
            : "",
        );
        break;
      case "childDatabase":
      case "linkedDatabase":
      case "chart":
        out.push(
          block.props?.databaseId
            ? `<p class="database"><a href="/${esc(String(block.props.databaseId))}">${esc(String(block.props?.title || "Untitled database"))}</a></p>`
            : "",
        );
        break;
      case "whiteboard": {
        const shapes = (block as { whiteboard?: Parameters<typeof sceneToSvg>[0] }).whiteboard;
        const svg = shapes?.length ? sceneToSvg(shapes, { title: "Whiteboard" }) : "";
        out.push(
          svg
            ? `<figure class="whiteboard">${svg}</figure>`
            : '<p class="whiteboard">Whiteboard</p>',
        );
        break;
      }
      case "grafana": {
        const config = parseConfig(block.props?.config);
        const queries = runnableQueries(config)
          .map((q) => `<code>${esc(q.expr)}</code>`)
          .join("<br>");
        out.push(
          `<figure class="grafana"><figcaption>${esc(config.title || "Grafana chart")}</figcaption>${queries ? `<pre>${queries}</pre>` : ""}</figure>`,
        );
        break;
      }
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
      case "tabs":
        out.push(
          `<div class="tabs">${(block.children ?? [])
            .map(
              (tab) =>
                `<section class="tab"><h3>${esc(tabTitle(tab))}</h3>${blocksToHtml(tab.children ?? [])}</section>`,
            )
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
  const cellAttrs = (c: any) => {
    const props = Array.isArray(c) ? {} : (c?.props ?? {});
    const classes = [
      props.backgroundColor && props.backgroundColor !== "default"
        ? `bg-${props.backgroundColor}`
        : "",
      props.textColor && props.textColor !== "default" ? `c-${props.textColor}` : "",
    ].filter(Boolean);
    const span = [
      Number(props.colspan) > 1 ? ` colspan="${Number(props.colspan)}"` : "",
      Number(props.rowspan) > 1 ? ` rowspan="${Number(props.rowspan)}"` : "",
    ].join("");
    return `${classes.length ? ` class="${esc(classes.join(" "))}"` : ""}${span}`;
  };
  const headerCols = Number(block.content?.headerCols ?? 0);
  const row = (r: any, header: boolean) =>
    `<tr>${(r.cells ?? [])
      .map((c: any, i: number) => {
        const tag = header || i < headerCols ? "th" : "td";
        return `<${tag}${cellAttrs(c)}>${cellHtml(c)}</${tag}>`;
      })
      .join("")}</tr>`;
  const headerRows = Math.max(1, Number(block.content?.headerRows ?? 1));
  return `<table><thead>${rows
    .slice(0, headerRows)
    .map((r) => row(r, true))
    .join("")}</thead><tbody>${rows
    .slice(headerRows)
    .map((r) => row(r, false))
    .join("")}</tbody></table>`;
}

export { esc };
