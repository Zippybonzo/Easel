/**
 * Writes the emoji the web app's picker offers (@emoji-mart/data) as a small JSON file Easel
 * Phoenix embeds. Run from apps/web, whose node_modules has the data:
 *
 *   cd apps/web && pnpm exec tsx ../phoenix/scripts/build-emoji.ts
 *
 * [category, [emoji, name, words to search, the five skin tones if it has them][]][]
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const data = require("@emoji-mart/data");

const drawn = data.categories.map((category: { id: string; emojis: string[] }) => [
  category.id,
  category.emojis.map((id) => {
    const { name, keywords, skins } = data.emojis[id];
    const words = [...new Set([id, ...keywords].map((word: string) => word.toLowerCase()))];
    const [plain, ...tones] = skins.map((skin: { native: string }) => skin.native);
    return tones.length === 5
      ? [plain, name, words.join(" "), tones]
      : [plain, name, words.join(" ")];
  }),
]);
writeFileSync(
  join(import.meta.dirname, "../crates/ui/assets/emoji/emoji.json"),
  `${JSON.stringify(drawn).replace(/\],\[/g, "],\n[")}\n`,
);
