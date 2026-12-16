/**
 * The built-in templates a title can ask for, by name and emoji only: the full templates (their
 * blocks and databases) stay out of the page bundle that offers the suggestion. Kept in step with
 * BUILT_IN_TEMPLATES by tests/unit/suggest-template.test.ts.
 */
export const SUGGESTED_TEMPLATES: readonly { id: string; name: string; emoji: string }[] = [
  { id: "meeting-notes", name: "Meeting notes", emoji: "📝" },
  { id: "weekly-plan", name: "Weekly plan", emoji: "📅" },
  { id: "project-tracker", name: "Project tracker", emoji: "🚀" },
  { id: "reading-list", name: "Reading list", emoji: "📚" },
  { id: "bug-tracker", name: "Bug tracker", emoji: "🐞" },
  { id: "design-spec", name: "Design spec", emoji: "🎨" },
  { id: "one-on-one", name: "1:1 notes", emoji: "🤝" },
  { id: "retrospective", name: "Retrospective", emoji: "🔁" },
  { id: "roadmap", name: "Roadmap", emoji: "🗺️" },
  { id: "docs-home", name: "Docs home", emoji: "🏠" },
  { id: "student-hub", name: "Student hub", emoji: "🍂" },
  { id: "team-home", name: "Team home", emoji: "🏡" },
];

/**
 * The template a new page's title asks for, so the empty page can offer it first: "Weekly team
 * meeting" gets Meeting notes, "Sprint 12 retro" gets Retrospective. One of the workspace's own
 * templates whose name the title repeats ("Design review" for "Design review – Nov 13") wins
 * over the built-in ones. Pure and deterministic.
 */

export type TemplateSuggestion =
  | { kind: "page"; id: string; name: string; emoji: string }
  | { kind: "workspace"; id: string; name: string; icon: unknown };

/** Most specific first: "weekly sync" is a meeting before it is a week's plan. */
const BY_WORDS: [RegExp, string][] = [
  [/\b(1:1|1-1|1on1|one[- ]on[- ]ones?)\b/, "one-on-one"],
  [/\b(retros?|retrospectives?|post-?mortems?)\b/, "retrospective"],
  [
    /\b(meetings?|stand-?ups?|syncs?|minutes|agendas?|kick-?offs?|check-?ins?|all-?hands)\b/,
    "meeting-notes",
  ],
  [/\b(weekly plan|week plan|my week|this week|next week|week \d+|planner)\b/, "weekly-plan"],
  [/\broadmaps?\b/, "roadmap"],
  [/\b(bugs?|bug tracker|triage)\b/, "bug-tracker"],
  [/\b(specs?|design docs?|prd|rfc)\b/, "design-spec"],
  [/\b(reading list|reading|books?)\b/, "reading-list"],
  [/\b(semester|coursework|classes|student)\b/, "student-hub"],
  [/\b(team home|team hub)\b/, "team-home"],
  [/\b(docs|documentation|wiki|handbook)\b/, "docs-home"],
  [/\b(project tracker|projects)\b/, "project-tracker"],
];

const STOP = new Set(["a", "an", "and", "the", "of", "for", "to", "in", "on", "my", "our", "with"]);

const words = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[^a-z0-9:]+/)
    .filter((word) => word && !STOP.has(word) && !/^\d+$/.test(word));

/** A workspace template fits when every word of its name (dates and numbers aside) is in the title. */
function fitsWorkspaceTemplate(title: string, name: string): boolean {
  const wanted = words(name);
  if (!wanted.length) return false;
  const have = new Set(words(title));
  return wanted.every((word) => have.has(word));
}

export function suggestTemplate(
  title: string,
  workspace: readonly { id: string; title: string; icon?: unknown }[] = [],
): TemplateSuggestion | null {
  const text = title.trim();
  if (!text) return null;
  const own = workspace
    .filter((t) => fitsWorkspaceTemplate(text, t.title))
    // The longest name is the most particular match ("Design review" over "Review").
    .sort((a, b) => words(b.title).length - words(a.title).length)[0];
  if (own) return { kind: "workspace", id: own.id, name: own.title, icon: own.icon ?? null };
  const lower = text.toLowerCase();
  for (const [pattern, id] of BY_WORDS) {
    if (!pattern.test(lower)) continue;
    const template = SUGGESTED_TEMPLATES.find((t) => t.id === id);
    if (template)
      return { kind: "page", id: template.id, name: template.name, emoji: template.emoji };
  }
  return null;
}
