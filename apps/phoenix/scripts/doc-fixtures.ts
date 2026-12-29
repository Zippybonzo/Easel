// Documents for crates/doc's tests, written and read by the web app's own code.
//
//   cd apps/web
//   pnpm exec tsx ../phoenix/scripts/doc-fixtures.ts write          regenerate tests/fixtures
//   pnpm exec tsx ../phoenix/scripts/doc-fixtures.ts read <dir>     check documents Phoenix edited
//
// `read` takes the directory the Rust tests fill when PHOENIX_DOC_OUT is set: for each `x.bin` it
// compares what the web app reads with `x.txt`, what Phoenix says the document holds.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Y from "../../web/node_modules/yjs";
import { blocksToYDoc, yDocToBlocks } from "../../web/src/server/durable-objects/yjs-blocks";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "../crates/doc/tests/fixtures");

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
let next = 0;
const block = (type: string, content?: unknown, props = {}, children: unknown[] = []) => ({
  id: `block-${++next}`,
  type,
  props,
  content,
  children,
});

const rich = [
  block("heading", [t("Plan "), t("bold", { bold: true })], { level: 2 }),
  block("paragraph", [
    t("Hello "),
    t("world", { bold: true, italic: true }),
    t(", see "),
    { type: "link", href: "https://example.com/a", content: [t("the docs")] },
    t(" 👩‍👩‍👧 naïve\nsecond line"),
  ]),
  block("bulletListItem", [t("One")], {}, [
    block("bulletListItem", [t("Nested a")]),
    block("numberedListItem", [t("Nested b")], {}, [block("paragraph", [t("Deep")])]),
    block("bulletListItem", [t("Nested c")]),
  ]),
  block("checkListItem", [t("Done")], { checked: true }),
  block("callout", [t("Careful", { textColor: "red" })], { icon: "💡", backgroundColor: "blue" }),
  block("codeBlock", [t("let a = 1;\nlet b = 2;")], { language: "rust" }),
  block("divider"),
  block("table", {
    type: "tableContent",
    columnWidths: [120, null],
    headerRows: 1,
    rows: [
      { cells: [[t("A")], [t("B")]] },
      { cells: [[t("1")], [t("two\nlines", { code: true })]] },
    ],
  }),
  {
    id: "cols",
    type: "columnList",
    props: {},
    children: [
      {
        id: "col-a",
        type: "column",
        props: { width: 1 },
        children: [block("paragraph", [t("Left")])],
      },
      {
        id: "col-b",
        type: "column",
        props: { width: 1 },
        children: [block("paragraph", [t("Right")])],
      },
    ],
  },
  block("paragraph", [t("End")]),
];

type AnyBlock = { id: string; type: string; props: any; content: any; children: AnyBlock[] };

const inline = (content: any): string =>
  Array.isArray(content)
    ? content
        .map((node: any) => {
          if (node.type === "link")
            return node.content.map((c: any) => `[${styles(c)}@${node.href}|${c.text}]`).join("");
          if (node.type !== "text") return `<${node.type}>`;
          return styles(node) ? `[${styles(node)}|${node.text}]` : node.text;
        })
        .join("")
        .replaceAll("\n", "⏎")
    : content?.type === "tableContent"
      ? rows(content)
      : "";
const rows = (table: any): string => {
  const widths = table.columnWidths.map((width: number | null) => width ?? "-").join(",");
  const cell = (c: any) =>
    `${c.props?.colspan ?? 1}x${c.props?.rowspan ?? 1}:${inline(c.content ?? c)}`;
  const lines = table.rows.map((row: any) => row.cells.map(cell).join("|")).join("/");
  return `${table.headerRows ?? 0},${table.headerCols ?? 0} ${widths} ${lines}`;
};
const styles = (node: any) =>
  Object.entries(node.styles ?? {})
    .filter(([, value]) => value)
    .map(([name, value]) => (value === true ? name : `${name}=${value}`))
    .sort()
    .join(",");
const outline = (blocks: AnyBlock[], depth = 0): string =>
  blocks
    .map((b) => {
      const line = `${"  ".repeat(depth)}${b.type}#${b.id} ${inline(b.content)}`.trimEnd();
      return `${line}\n${outline(b.children ?? [], depth + 1)}`;
    })
    .join("");

const [mode, dir] = process.argv.slice(2);
if (mode === "write") {
  const doc = blocksToYDoc(rich);
  writeFileSync(join(fixtures, "rich.bin"), Y.encodeStateAsUpdate(doc));
  // Phoenix sees the runs either side of a line break as two.
  const text = outline(yDocToBlocks(doc) as AnyBlock[]).replace(
    /\[([^|\]]*)\|([^\]]*⏎[^\]]*)\]/g,
    (_, style: string, run: string) =>
      run
        .split("⏎")
        .map((line) => `[${style}|${line}]`)
        .join("⏎"),
  );
  writeFileSync(join(fixtures, "rich.txt"), text);
  writeFileSync(join(fixtures, "rich.json"), `${JSON.stringify(yDocToBlocks(doc), null, 1)}\n`);
} else if (mode === "read" && dir) {
  let bad = 0;
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".bin"))) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, readFileSync(join(dir, name)));
    const got = outline(yDocToBlocks(doc) as AnyBlock[]);
    // The web app reports one run where Phoenix sees two with a line break between.
    const want = readFileSync(join(dir, name.replace(/bin$/, "txt")), "utf8").replace(
      /\[([^|\]]*)\|([^\]]*)\](⏎+)\[\1\|/g,
      "[$1|$2$3",
    );
    if (got !== want) {
      bad++;
      console.log(`✗ ${name}\n--- web\n${got}--- phoenix\n${want}`);
    } else console.log(`✓ ${name}`);
  }
  process.exit(bad ? 1 : 0);
} else {
  console.error("Usage: doc-fixtures.ts write | read <dir>");
  process.exit(1);
}
