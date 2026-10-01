import { inlineToPlain } from "@/lib/rich-text";

export type RuleOperator = "is" | "is_not" | "contains" | "is_empty" | "is_not_empty";

export type ConditionRule = { questionId: string; operator: string; value?: unknown };

export type Conditional = { match?: "all" | "any"; rules: ConditionRule[] } | null;

export const START_SECTION_ID = "__start";

export type RouteTarget = "next" | "submit" | (string & {});

export type RouteRule = ConditionRule & { target: RouteTarget };

export type SectionRouting = { rules: RouteRule[]; fallback: RouteTarget };

export type FormSection = {
  id: string;
  title: string;
  description: string;
  block: any | null;
  blocks: any[];
  routing: SectionRouting;
};

export type QuestionRef = { id: string; propertyId: string; conditional?: Conditional };

export const emptyRouting = (): SectionRouting => ({ rules: [], fallback: "next" });

export function parseJsonProp<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "object") return raw as T;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export const parseOverride = (raw: unknown): Record<string, any> =>
  parseJsonProp<Record<string, any>>(raw, {});

export const parseConditional = (raw: unknown): Conditional =>
  parseJsonProp<Conditional>(raw, null);

export function parseRouting(raw: unknown): SectionRouting {
  const parsed = parseJsonProp<Partial<SectionRouting>>(raw, {});
  return {
    rules: Array.isArray(parsed.rules) ? (parsed.rules as RouteRule[]) : [],
    fallback: parsed.fallback ?? "next",
  };
}

export function answerList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === "string" || typeof v === "number")
    ? value.map(String)
    : null;
}

export function answerText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const list = answerList(value);
    return list ? list.join(", ") : inlineToPlain(value);
  }
  if (typeof value === "object") {
    const start = (value as { start?: unknown }).start;
    if (typeof start === "string") return start;
    return inlineToPlain(value);
  }
  return String(value);
}

function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") return false;
  return answerText(value).trim() === "";
}

function answerFor(
  rule: ConditionRule,
  answers: Record<string, unknown>,
  questions: QuestionRef[],
): { found: boolean; value: unknown } {
  const source = questions.find((q) => q.id === rule.questionId);
  if (!source) return { found: false, value: undefined };
  return { found: true, value: answers[source.propertyId] };
}

export function evaluateRule(
  rule: ConditionRule,
  answers: Record<string, unknown>,
  questions: QuestionRef[],
): boolean {
  const { found, value } = answerFor(rule, answers, questions);
  if (!found) return true;

  const list = answerList(value);
  const target = rule.value === null || rule.value === undefined ? "" : String(rule.value);
  const equals = list ? list.includes(target) : answerText(value) === target;

  switch (rule.operator) {
    case "is":
      return equals;
    case "is_not":
      return !equals;
    case "contains": {
      const needle = target.toLowerCase();
      return list
        ? list.some((v) => v.toLowerCase().includes(needle))
        : answerText(value).toLowerCase().includes(needle);
    }
    case "is_empty":
      return isBlank(value);
    case "is_not_empty":
      return !isBlank(value);
    default:
      return true;
  }
}

export function evaluateConditional(
  conditional: Conditional | undefined,
  answers: Record<string, unknown>,
  questions: QuestionRef[],
): boolean {
  if (!conditional?.rules?.length) return true;
  const results = conditional.rules.map((rule) => evaluateRule(rule, answers, questions));
  return conditional.match === "any" ? results.some(Boolean) : results.every(Boolean);
}

function inlineText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((node: any) => String(node?.text ?? "")).join("");
}

export function splitSections(document: any[]): FormSection[] {
  const blocks = Array.isArray(document) ? document : [];
  const sections: FormSection[] = [];
  let current: FormSection = {
    id: START_SECTION_ID,
    title: "",
    description: "",
    block: null,
    blocks: [],
    routing: emptyRouting(),
  };

  for (const block of blocks) {
    if (block?.type === "section") {
      if (current.block || current.blocks.length) sections.push(current);
      current = {
        id: block.id,
        title: inlineText(block.content),
        description: String(block.props?.description ?? ""),
        block,
        blocks: [],
        routing: parseRouting(block.props?.routing),
      };
      continue;
    }
    current.blocks.push(block);
  }
  sections.push(current);

  if (sections.length === 1) sections[0]!.routing = { rules: [], fallback: "submit" };
  return sections;
}

export function sectionIndexById(sections: FormSection[], id: string): number {
  return sections.findIndex((s) => s.id === id);
}

function targetToIndex(
  sections: FormSection[],
  from: number,
  target: RouteTarget,
): number | "submit" {
  if (target === "submit") return "submit";
  if (target === "next" || !target) return from + 1 >= sections.length ? "submit" : from + 1;
  const index = sectionIndexById(sections, target);
  if (index < 0) return from + 1 >= sections.length ? "submit" : from + 1;
  return index;
}

export function resolveNext(
  sections: FormSection[],
  index: number,
  answers: Record<string, unknown>,
  questions: QuestionRef[],
): number | "submit" {
  const section = sections[index];
  if (!section) return "submit";
  for (const rule of section.routing.rules) {
    if (!rule?.target) continue;
    if (evaluateRule(rule, answers, questions)) return targetToIndex(sections, index, rule.target);
  }
  return targetToIndex(sections, index, section.routing.fallback);
}

export function visitedSections(
  sections: FormSection[],
  answers: Record<string, unknown>,
  questions: QuestionRef[],
): number[] {
  const path: number[] = [];
  const seen = new Set<number>();
  let index = 0;
  while (index >= 0 && index < sections.length && !seen.has(index)) {
    seen.add(index);
    path.push(index);
    const next = resolveNext(sections, index, answers, questions);
    if (next === "submit") break;
    index = next;
  }
  return path;
}

export function effectiveAnswers(
  questions: QuestionRef[],
  answers: Record<string, unknown>,
  reached?: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const question of questions) {
    if (reached && !reached.has(question.id)) continue;
    if (!evaluateConditional(question.conditional, out, questions)) continue;
    if (question.propertyId in answers) out[question.propertyId] = answers[question.propertyId];
  }
  return out;
}

export function isHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function questionIdsIn(sections: FormSection[], indexes: number[]): Set<string> {
  const ids = new Set<string>();
  const walk = (blocks: any[]) => {
    for (const block of blocks ?? []) {
      if (block?.type === "question" && block.props?.propertyId) ids.add(block.id);
      if (block?.children?.length) walk(block.children);
    }
  };
  for (const index of indexes) {
    const section = sections[index];
    if (section) walk(section.blocks);
  }
  return ids;
}
