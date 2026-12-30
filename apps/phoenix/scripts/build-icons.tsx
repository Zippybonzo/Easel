/**
 * Draws every icon the web app uses into three JSON files Easel Phoenix embeds, so both clients
 * share the same glyphs. Run from apps/web (its node_modules has React and the icon sets):
 *
 *   cd apps/web && pnpm exec tsx ../phoenix/scripts/build-icons.tsx
 *
 * - ui.json: the app's own icons (src/ui/icons), by the name the web imports them under, and the
 *   "view.*" / "prop.*" glyphs of src/ui/icon.tsx.
 * - lucide.json: every Lucide icon, by the kebab-case name a page's icon is stored under.
 * - agents.json: the doodles agents wear (src/ui/ai/agent-avatar.tsx) and the colours behind them,
 *   in the web app's order, which an agent without one is given its own by.
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const web = process.cwd();
const out = join(import.meta.dirname, "../crates/ui/assets/icons");
const require = createRequire(join(web, "package.json"));
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

type Drawn = Record<string, string>;

/** Keeps the drawing and its viewBox, and drops what only a browser needs. */
function strip(markup: string): string {
  return markup
    .replace(/ (class|aria-hidden|focusable|data-[\w-]+)="[^"]*"/g, "")
    .replace(/ style="[^"]*"/g, "");
}

const icons = require(join(web, "src/ui/icons.tsx"));
const { Icon, uiIconNames } = require(join(web, "src/ui/icon.tsx"));
const ui: Drawn = {};
for (const [name, component] of Object.entries(icons)) {
  if (!component || !/^[A-Z]/.test(name)) continue;
  ui[name] = strip(renderToStaticMarkup(createElement(component as never, { size: 16 })));
}
for (const name of uiIconNames)
  ui[name] = strip(renderToStaticMarkup(createElement(Icon, { name, size: 16 })));

const lucide: Drawn = {};
const { icons: all } = require("lucide-react");
const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-zA-Z])(\d)/g, "$1-$2")
    .toLowerCase();
for (const [name, component] of Object.entries(all))
  lucide[kebab(name)] = strip(
    renderToStaticMarkup(createElement(component as never, { size: 24 })),
  );

const write = (file: string, drawn: Drawn) => {
  const sorted = Object.fromEntries(Object.entries(drawn).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(join(out, file), `${JSON.stringify(sorted, null, 0).replace(/","/g, '",\n"')}\n`);
  console.log(file, Object.keys(sorted).length);
};
write("ui.json", ui);
write("lucide.json", lucide);

const faces = require(join(web, "src/ui/ai/agent-avatar.tsx"));
const arts = faces.AGENT_ART_IDS.map((art: string) => {
  const drawn = renderToStaticMarkup(
    createElement(faces.AgentAvatar, { icon: faces.agentArtIcon(art, "gray"), size: 36 }),
  );
  const svg = drawn.slice(drawn.indexOf("<svg"), drawn.indexOf("</svg>") + 6);
  const bare = strip(svg).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  return [art, bare.replace(faces.AGENT_COLORS.gray, "BACK")];
});
const agents = { arts, colors: Object.entries(faces.AGENT_COLORS) };
writeFileSync(join(out, "agents.json"), `${JSON.stringify(agents).replace(/\],\[/g, "],\n[")}\n`);
console.log("agents.json", arts.length);
