/**
 * Writes crates/editor/assets/emoji.tsv: what the editor's `:` menu searches. One emoji a line,
 * as `emoji, shortcode, name and keywords`, from the set the web app uses.
 *
 * Run from apps/web: pnpm exec tsx ../phoenix/scripts/build-emoji.ts
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

type Emoji = { id: string; name: string; keywords: string[]; skins: { native: string }[] };

const load = createRequire(join(process.cwd(), "package.json"));
const { categories, emojis } = load("@emoji-mart/data") as {
  categories: { emojis: string[] }[];
  emojis: Record<string, Emoji>;
};
const lines = categories
  .flatMap((category) => category.emojis)
  .map((id) => emojis[id]!)
  .map(({ id, name, keywords, skins }) =>
    [skins[0]!.native, id, [name.toLowerCase(), ...keywords].join(" ")].join("\t"),
  );
writeFileSync(join(__dirname, "../crates/editor/assets/emoji.tsv"), `${lines.join("\n")}\n`);
