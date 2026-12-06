/**
 * "Add icon" puts an icon on the page straight away (click it to change it). When the title
 * says what the page is for, the emoji says it too; otherwise it's one of a calm, varied set.
 * Pure and deterministic for a given title and roll, so it can be tested.
 */

const BY_WORD: [RegExp, string][] = [
  [/\b(meeting|standup|stand-up|sync|1:1|one-on-one|minutes|agenda)s?\b/, "🗓️"],
  [/\b(notes?|journal|diary|log)\b/, "📝"],
  [/\b(plan|planning|roadmap|strategy|goals?|okrs?|quarter|q[1-4])\b/, "🗺️"],
  [/\b(tasks?|todos?|to-dos?|checklist|backlog)\b/, "✅"],
  [/\b(projects?|launch|release|ship)\b/, "🚀"],
  [/\b(ideas?|brainstorm|inspiration)\b/, "💡"],
  [/\b(design|mockups?|wireframes?|brand|art|illustration)\b/, "🎨"],
  [/\b(docs?|documentation|wiki|guide|handbook|manual|readme)\b/, "📘"],
  [/\b(bugs?|issues?|incidents?|postmortem)\b/, "🐛"],
  [/\b(budget|finance|expenses?|invoices?|costs?)\b/, "💰"],
  [/\b(travel|trip|holiday|vacation|flight)s?\b/, "✈️"],
  [/\b(reading|books?|library)\b/, "📚"],
  [/\b(recipes?|cooking|meal|food)s?\b/, "🍳"],
  [/\b(hiring|recruiting|candidates?|interviews?|onboarding)\b/, "🤝"],
  [/\b(research|study|experiment|analysis)\b/, "🔬"],
  [/\b(team|people|crew|members?)\b/, "👥"],
  [/\b(welcome|hello|start|getting started)\b/, "👋"],
  [/\b(calendar|schedule|events?|dates?)\b/, "📅"],
  [/\b(music|playlist|songs?)\b/, "🎵"],
  [/\b(fitness|workout|health|habits?)\b/, "🌱"],
];

const CALM = [
  "📄",
  "📌",
  "🌿",
  "🧭",
  "🪴",
  "🌊",
  "⭐",
  "🔖",
  "🍀",
  "🌙",
  "☀️",
  "🧩",
  "🎯",
  "📎",
  "🗂️",
  "🪄",
  "🌸",
  "🍋",
  "🐚",
  "🪁",
  "🎈",
  "🧡",
  "💫",
  "🌻",
];

export function suggestIcon(title: string, roll = Math.random()): string {
  return iconFromWords(title) ?? CALM[Math.floor(roll * CALM.length) % CALM.length]!;
}

/** The emoji a title's words call for ("Design" → 🎨), or null when none of them says what it is. */
export function iconFromWords(title: string): string | null {
  const text = title.toLowerCase();
  for (const [pattern, emoji] of BY_WORD) if (pattern.test(text)) return emoji;
  return null;
}
