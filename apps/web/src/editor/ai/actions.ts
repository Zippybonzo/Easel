/**
 * The writing tools' vocabulary, shared by the editor (menus) and the server (prompts). Pure
 * data: nothing here imports React or server code.
 */

/** Actions that work on selected text. */
export const SELECTION_ACTIONS = [
  "improve",
  "fix",
  "shorter",
  "longer",
  "simplify",
  "tone",
  "translate",
  "reformat",
  "explain",
  "summarize",
  "action_items",
  "custom",
] as const;

/** Actions that work from the caret, with nothing selected. */
export const CARET_ACTIONS = ["continue", "draft", "summarize_page", "action_items_page"] as const;

/** Reworks a result that has not been accepted yet ("make it shorter", a follow-up). */
export const REFINE_ACTIONS = ["refine"] as const;

/** An AI block generating its content. */
export const BLOCK_ACTIONS = ["block"] as const;

export const WRITING_ACTIONS = [
  ...SELECTION_ACTIONS,
  ...CARET_ACTIONS,
  ...REFINE_ACTIONS,
  ...BLOCK_ACTIONS,
] as const;
export type WritingAction = (typeof WRITING_ACTIONS)[number];
export type SelectionAction = (typeof SELECTION_ACTIONS)[number];

export const TONES = ["professional", "casual", "direct", "confident", "friendly"] as const;
export type Tone = (typeof TONES)[number];

export const TONE_LABELS: Record<Tone, string> = {
  professional: "Professional",
  casual: "Casual",
  direct: "Direct",
  confident: "Confident",
  friendly: "Friendly",
};

/** What "Reformat" can turn a selection into. The server accepts nothing else. */
export const FORMATS = ["table", "bullets", "numbered", "checklist", "paragraphs"] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_LABELS: Record<Format, string> = {
  table: "As a table",
  bullets: "As a bulleted list",
  numbered: "As a numbered list",
  checklist: "As a checklist",
  paragraphs: "As paragraphs",
};

/** Starting shapes for a draft. The prompt box fills in a lead-in and waits for the topic. */
export const SHAPES = [
  "brainstorm",
  "outline",
  "blog",
  "agenda",
  "pros_cons",
  "email",
  "meeting_notes",
  "project_brief",
  "status_update",
] as const;
export type Shape = (typeof SHAPES)[number];

export const SHAPE_LABELS: Record<Shape, { label: string; lead: string }> = {
  brainstorm: { label: "Brainstorm ideas", lead: "Brainstorm ideas about " },
  outline: { label: "Outline", lead: "Write an outline for " },
  blog: { label: "Blog post", lead: "Write a blog post about " },
  agenda: { label: "Meeting agenda", lead: "Write a meeting agenda for " },
  pros_cons: { label: "Pros and cons", lead: "List the pros and cons of " },
  email: { label: "Email", lead: "Write an email to " },
  meeting_notes: { label: "Meeting notes", lead: "Set up meeting notes for " },
  project_brief: { label: "Project brief", lead: "Write a project brief for " },
  status_update: { label: "Status update", lead: "Write a status update on " },
};

/** Languages offered by "Translate". The server accepts nothing else. */
export const LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Portuguese (Brazil)",
  "Dutch",
  "Polish",
  "Swedish",
  "Danish",
  "Norwegian",
  "Finnish",
  "Icelandic",
  "Czech",
  "Slovak",
  "Hungarian",
  "Romanian",
  "Bulgarian",
  "Greek",
  "Turkish",
  "Russian",
  "Ukrainian",
  "Arabic",
  "Hebrew",
  "Persian",
  "Hindi",
  "Bengali",
  "Urdu",
  "Tamil",
  "Indonesian",
  "Malay",
  "Thai",
  "Vietnamese",
  "Filipino",
  "Japanese",
  "Korean",
  "Chinese (Simplified)",
  "Chinese (Traditional)",
  "Swahili",
  "Catalan",
  "Welsh",
  "Irish",
] as const;
export type Language = (typeof LANGUAGES)[number];

/** Most text a person can send for rewriting at once: about 4,000 words. */
export const MAX_SELECTION_CHARS = 24_000;
/** Context around a selection: enough to match the voice and resolve "it" and "they". */
export const MAX_CONTEXT_CHARS = 6_000;
/** A whole page, for summaries, action items and AI blocks. */
export const MAX_PAGE_CHARS = 16_000;
export const MAX_INSTRUCTION_CHARS = 2_000;

/** Whether a selection action's natural result goes under the selection rather than over it. */
export const INSERTS_BELOW: ReadonlySet<WritingAction> = new Set([
  "explain",
  "summarize",
  "action_items",
]);
