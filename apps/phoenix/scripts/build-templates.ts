/**
 * Writes what Easel Phoenix's template gallery lists: the web app's built-in page and database
 * templates, without their contents (the server builds them from the id). Run from apps/web:
 *
 *   cd apps/web && pnpm exec tsx ../phoenix/scripts/build-templates.ts
 *
 * { categories: [id, label][], templates: { id, database, category, name, description, emoji }[] }
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN_TEMPLATES, TEMPLATE_CATEGORIES } from "../../web/src/templates";
import { DATABASE_TEMPLATES, DATABASE_TEMPLATE_CATEGORIES } from "../../web/src/templates/databases";

// The same order as the web gallery: the database categories, with the page-only ones after
// engineering.
const categories = DATABASE_TEMPLATE_CATEGORIES.map((c): [string, string] => [c.id, c.label]);
for (const { id, label } of TEMPLATE_CATEGORIES) {
  if (categories.some(([known]) => known === id)) continue;
  const after = categories.findIndex(([known]) => known === "engineering");
  categories.splice(after + 1, 0, [id, label]);
}

const entry = (
  t: { id: string; category: string; name: string; description: string; emoji: string },
  database: boolean,
) => ({
  id: t.id,
  database,
  category: t.category,
  name: t.name,
  description: t.description,
  emoji: t.emoji,
});
const templates = [
  ...DATABASE_TEMPLATES.map((t) => entry(t, true)),
  ...BUILT_IN_TEMPLATES.map((t) => entry(t, false)),
];

writeFileSync(
  join(import.meta.dirname, "../crates/settings/assets/templates.json"),
  `${JSON.stringify({ categories, templates }, null, 1)}\n`,
);
