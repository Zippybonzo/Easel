import { providerName, providerOf } from "@/editor/embed-url";
import { parseConfig, runnableQueries } from "@/lib/grafana/config";
import { inlineToMarkdown, inlineToPlain } from "@/lib/rich-text";
import { agentLine } from "./agents";

export type Block = {
  id: string;
  type: string;
  props?: Record<string, any>;
  content?: any;
  children?: Block[];
};

export function blocksToMarkdown(blocks: Block[], depth = 0): string {
  const out: string[] = [];
  let numbering = 0;
  for (const block of blocks ?? []) {
    const indent = "  ".repeat(depth);
    const text = inlineToMarkdown(block.content);
    switch (block.type) {
      case "heading":
        out.push(`${"#".repeat(Math.min(6, Number(block.props?.level ?? 1)))} ${text}`);
        numbering = 0;
        break;
      case "toggleHeading":
        out.push(`${"#".repeat(Math.min(6, Number(block.props?.level ?? 1)))} ${text}`);
        numbering = 0;
        break;
      case "bulletListItem":
        out.push(`${indent}- ${text}`);
        break;
      case "numberedListItem":
        numbering++;
        out.push(`${indent}${numbering}. ${text}`);
        break;
      case "checkListItem":
        out.push(`${indent}- [${block.props?.checked ? "x" : " "}] ${text}`);
        break;
      case "toggleListItem":
        out.push(`${indent}- ${text}`);
        break;
      case "quote":
        out.push(`> ${text}`);
        break;
      case "callout":
        out.push(`> ${block.props?.icon ?? "💡"} ${text}`);
        break;
      case "codeBlock": {
        const code = inlineToPlain(block.content);
        const fence = code.includes("```") ? "````" : "```";
        const language =
          block.props?.language && block.props.language !== "text" ? block.props.language : "";
        out.push(`${fence}${language}\n${code}\n${fence}`);
        if (block.props?.caption) out.push(`*${block.props.caption}*`);
        break;
      }
      case "divider":
        out.push("---");
        break;
      case "pageBreak":
        out.push("\n\\pagebreak\n");
        break;
      case "image":
        out.push(
          `![${block.props?.caption ?? ""}](${block.props?.url ?? block.props?.fileId ?? ""})`,
        );
        break;
      case "video":
      case "audio":
      case "file":
      case "pdf":
        out.push(`[${block.props?.name || block.type}](${block.props?.url ?? ""})`);
        if (block.props?.caption) out.push(`*${block.props.caption}*`);
        break;
      case "bookmark":
        out.push(`[${block.props?.title ?? block.props?.url ?? ""}](${block.props?.url ?? ""})`);
        break;
      case "embed": {
        const url = String(block.props?.url ?? "");
        const name = providerName(block.props?.provider || providerOf(url));
        if (url) out.push(`[${block.props?.caption || (name === "Embed" ? url : name)}](${url})`);
        break;
      }
      case "whiteboard": {
        const shapes = ((block as { whiteboard?: { type: string; text: string }[] }).whiteboard ??
          []) as { type: string; text: string }[];
        const notes = shapes
          .filter(
            (shape) => (shape.type === "text" || shape.type === "sticky") && shape.text.trim(),
          )
          .map((shape) => `> ${shape.text.trim().replace(/\n/g, "\n> ")}`);
        out.push(["*Whiteboard*", ...notes].join("\n\n"));
        break;
      }
      case "grafana": {
        const config = parseConfig(block.props?.config);
        const queries = runnableQueries(config).map((q) => q.expr);
        out.push(
          [
            `*Grafana chart${config.title ? `: ${config.title}` : ""}*`,
            ...(queries.length ? [`\`\`\`promql\n${queries.join("\n")}\n\`\`\``] : []),
          ].join("\n\n"),
        );
        break;
      }
      case "equation":
        out.push(`$$\n${block.props?.latex ?? ""}\n$$`);
        break;
      case "childPage":
        out.push(`- [[${block.props?.title ?? block.props?.pageId ?? "Page"}]]`);
        break;
      case "linkToPage":
      case "pageEmbed":
        out.push(`- [[${block.props?.title ?? block.props?.pageId ?? "Page"}]]`);
        break;
      case "linkedBase":
        out.push(block.props?.baseId ? `[Base view](/${block.props.baseId})` : "");
        break;
      case "childDatabase":
      case "linkedDatabase":
      case "chart":
      case "kanban":
        out.push(
          block.props?.databaseId
            ? `[${block.props?.title || "Untitled database"}](/${block.props.databaseId})`
            : "",
        );
        break;
      case "tableOfContents":
        out.push("<!-- table of contents -->");
        break;
      case "breadcrumb":
        out.push("<!-- breadcrumb -->");
        break;
      case "table":
        out.push(tableToMarkdown(block));
        break;
      case "button":
        out.push(`**[${block.props?.label || "Button"}]**`);
        break;
      case "syncedBlock":
      case "aiBlock":
        out.push(blocksToMarkdown(block.children ?? [], depth));
        break;
      case "aiImage":
        if (block.props?.url)
          out.push(
            `![${String(block.props?.prompt ?? "").replace(/[\[\]\n]/g, " ")}](${block.props.url})`,
          );
        break;
      case "agentEmbed":
        out.push(`*${agentLine(block)}*`);
        break;
      case "columnList":
        out.push(
          (block.children ?? []).map((c) => blocksToMarkdown(c.children ?? [], depth)).join("\n\n"),
        );
        break;
      case "tabs":
        out.push(
          (block.children ?? [])
            .map((tab) =>
              [`### ${tabTitle(tab)}`, blocksToMarkdown(tab.children ?? [], depth)]
                .filter(Boolean)
                .join("\n\n"),
            )
            .join("\n\n"),
        );
        break;
      default:
        if (text) out.push(`${indent}${text}`);
        else out.push("");
    }
    if (
      block.children?.length &&
      !["syncedBlock", "aiBlock", "columnList", "tabs"].includes(block.type)
    )
      out.push(blocksToMarkdown(block.children, depth + 1));
    if (
      !["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"].includes(
        block.type,
      )
    )
      numbering = 0;
  }
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** A tab's title with its emoji icon in front, for exports that show tabs as headings. */
export function tabTitle(tab: Block): string {
  const icon = String(tab.props?.icon ?? "");
  const emoji = icon && !/^(lucide|file):/.test(icon) ? `${icon} ` : "";
  return `${emoji}${String(tab.props?.title ?? "") || "Untitled"}`;
}

function tableToMarkdown(block: Block): string {
  const rows: any[] = block.content?.rows ?? [];
  if (!rows.length) return "";
  const cells = (row: any) =>
    (row.cells ?? []).map((c: any) => inlineToMarkdown(Array.isArray(c) ? c : (c?.content ?? c)));
  const header = cells(rows[0]);
  const body = rows.slice(1).map(cells);
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...body.map((r: string[]) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

export function pageToMarkdown(page: {
  title: string;
  icon?: any;
  blocks: Block[];
  properties?: { name: string; value: string }[];
}): string {
  const parts = [`# ${page.title || "Untitled"}`];
  if (page.properties?.length)
    parts.push(page.properties.map((p) => `**${p.name}:** ${p.value}`).join("\n"));
  parts.push(blocksToMarkdown(page.blocks));
  return parts.filter(Boolean).join("\n\n");
}
