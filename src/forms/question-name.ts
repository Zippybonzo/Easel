/** The placeholder names "Add a question" gives the properties it makes ("Question 2"). */
const PLACEHOLDER = /^(question|long answer|choices?|untitled question)( \d+)?$/i;

const MAX_NAME = 120;

/** A question's words as a property name: one line, trimmed, short enough to keep. */
export function questionPropertyName(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

/** `name`, or "name 2", "name 3"… so it differs from every other property's name. */
export function uniqueQuestionName(name: string, others: string[]): string {
  const taken = new Set(others.map((n) => n.trim().toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, MAX_NAME - String(n).length - 1)} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/**
 * The name a question's property should take now that the question reads `text`, or null to
 * leave it. A property follows its question while nobody has named it themselves: it still
 * has the placeholder "Add a question" gave it, it was made in this sitting, or its name
 * is what the question said before this edit. A property someone picked from the database,
 * or renamed, keeps its name.
 */
export function followQuestionName(input: {
  text: string;
  previousText?: string | null;
  property: { id: string; name: string };
  /** Made by "Add a question" (or "/") since the builder opened. */
  createdHere: boolean;
  /** Every other property's name. */
  others: string[];
}): string | null {
  const name = questionPropertyName(input.text);
  if (!name) return null;
  const current = input.property.name;
  const previous = input.previousText != null ? questionPropertyName(input.previousText) : null;
  const follows =
    input.createdHere ||
    PLACEHOLDER.test(current.trim()) ||
    (!!previous &&
      [previous, uniqueQuestionName(previous, input.others)].some(
        (was) => was.toLowerCase() === current.trim().toLowerCase(),
      ));
  if (!follows) return null;
  const next = uniqueQuestionName(name, input.others);
  return next === current ? null : next;
}

/** The types a short-answer question switches to by what it asks. */
export const QUESTION_RETYPES = ["email", "phone", "url"] as const;
export type QuestionRetype = (typeof QUESTION_RETYPES)[number];

/**
 * The type a plain short-answer question should become because of its words ("Your email"
 * asks for an Email), or null. Only a Text property made in this sitting qualifies, so it
 * can't have answers yet, and only the types a name can't get wrong: email, phone, link.
 */
export function followQuestionType(input: {
  text: string;
  property: { type: string };
  createdHere: boolean;
  suggest: (name: string) => { type: string } | null;
}): QuestionRetype | null {
  if (!input.createdHere || input.property.type !== "text") return null;
  const name = questionPropertyName(input.text);
  if (!name) return null;
  const type = input.suggest(name)?.type;
  return (QUESTION_RETYPES as readonly string[]).includes(type ?? "")
    ? (type as QuestionRetype)
    : null;
}
