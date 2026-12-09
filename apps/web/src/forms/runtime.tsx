"use client";

import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { ApiError, apiPost } from "@/lib/fetcher";
import { prefersReducedMotion } from "@/lib/motion";
import { inlineToPlain } from "@/lib/rich-text";
import { Button } from "@/ui/button";
import { ArrowLeft, ArrowRight, Check } from "@/ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { QuestionInput } from "./inputs";
import { applyOverride } from "./overrides";
import {
  type Conditional,
  type FormSection,
  effectiveAnswers,
  evaluateConditional,
  isHttpsUrl,
  parseConditional,
  parseOverride,
  questionIdsIn,
  resolveNext,
  splitSections,
} from "./sections";
import { type TurnstileHandle, TurnstileWidget } from "./turnstile";

export type FormPayload = {
  viewId: string;
  document: any[];
  settings: any;
  publicToken: string;
  properties: PropertyDTO[];
  members?: { id: string; name: string }[];
};

type Question = {
  id: string;
  propertyId: string;
  label: string;
  description?: string;
  required: boolean;
  placeholder?: string;
  override: Record<string, any>;
  conditional: Conditional;
};

/** The public page sets these so cards sit above the page in every theme; elsewhere they fall back. */
const CARD_SURFACE = "bg-[var(--form-card,var(--bg-primary))]";
const PAGE_SURFACE = "bg-[var(--form-page,var(--bg-primary))]";
const CARD_CLASS = `rounded-[8px] ${CARD_SURFACE} shadow-[var(--shadow-card)]`;
const PROGRESS_FILL_CLASS =
  "block h-full rounded-full bg-[var(--accent)] transition-[width] duration-(--dur-panel) ease-(--ease-out)";

const fieldId = (questionId: string) => `q-${questionId}`;

/** Brings the first question with a problem into view and puts the caret in it. */
function revealQuestion(questionId: string) {
  requestAnimationFrame(() => {
    const card = document.getElementById(`${fieldId(questionId)}-card`);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    card
      .querySelector<HTMLElement>("input:not([type=hidden]), textarea, button, [tabindex='0']")
      ?.focus({ preventScroll: true });
  });
}

export function extractQuestions(document: any[]): Question[] {
  const out: Question[] = [];
  const walk = (blocks: any[]) => {
    for (const block of blocks ?? []) {
      if (block.type === "question" && block.props?.propertyId)
        out.push({
          id: block.id,
          propertyId: block.props.propertyId,
          label: (block.content ?? []).map((c: any) => c.text ?? "").join(""),
          description: block.props.description,
          required: !!block.props.required,
          placeholder: block.props.placeholder,
          override: parseOverride(block.props.inputOverride),
          conditional: parseConditional(block.props.conditional),
        });
      if (block.children?.length) walk(block.children);
    }
  };
  walk(document);
  return out;
}

export function FormRuntime({
  form,
  preview,
  turnstileSiteKey,
  loggedIn,
  fillToken,
}: {
  form: FormPayload;
  preview?: boolean;
  turnstileSiteKey?: string | null;
  loggedIn?: boolean;
  fillToken?: string | null;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const [path, setPath] = useState<number[]>([0]);

  const questions = useMemo(() => extractQuestions(form.document), [form.document]);
  const sections = useMemo(() => splitSections(form.document), [form.document]);
  const byPropertyId = useMemo(
    () => new Map(form.properties.map((p) => [p.id, p])),
    [form.properties],
  );

  const paged = sections.length > 1;
  const current = path[path.length - 1] ?? 0;
  const section = sections[current] ?? sections[0]!;

  useEffect(() => {
    setPath([0]);
  }, [form.document]);

  // The form is replaced by the confirmation, so move focus (and the viewport) to it.
  const doneRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const settings = form.settings ?? {};

  const shown = useMemo(() => {
    const out = new Set<string>();
    const seen: Record<string, unknown> = {};
    for (const question of questions) {
      if (!evaluateConditional(question.conditional, seen, questions)) continue;
      out.add(question.id);
      if (question.propertyId in answers) seen[question.propertyId] = answers[question.propertyId];
    }
    return out;
  }, [questions, answers]);

  const visible = (question: Question) => shown.has(question.id);

  const validate = (scope: Question[]): Record<string, string> => {
    const next: Record<string, string> = {};
    for (const question of scope) {
      if (!visible(question)) continue;
      const property = byPropertyId.get(question.propertyId);
      if (!property) continue;
      const core = propertyType(property.type);
      const value = answers[question.propertyId] ?? core.empty();
      const validated = core.validate(value, property.config);
      if (!validated.ok) {
        next[question.propertyId] = validated.error;
        continue;
      }
      const bounded = applyOverride(property, question.override, validated.value);
      if (!bounded.ok) next[question.propertyId] = bounded.error;
      else if (question.required && core.isEmpty(bounded.value as never, property.config))
        next[question.propertyId] = "This question is required";
    }
    return next;
  };

  const questionsOf = (indexes: number[]) => {
    const ids = questionIdsIn(sections, indexes);
    return questions.filter((q) => ids.has(q.id));
  };

  const reachable = useMemo(() => {
    const walked: number[] = [];
    const seen = new Set<number>();
    let index = 0;
    while (index >= 0 && index < sections.length && !seen.has(index)) {
      seen.add(index);
      walked.push(index);
      const next = resolveNext(sections, index, answers, questions);
      if (next === "submit") break;
      index = next;
    }
    return walked;
  }, [sections, answers, questions]);

  if (done)
    return (
      <div
        role="status"
        tabIndex={-1}
        ref={doneRef}
        className={`easel-fade flex flex-col items-center px-6 py-14 text-center outline-none ${CARD_CLASS}`}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent)]">
          <Check size={16} aria-hidden className="easel-check" />
        </span>
        <p className="mt-4 max-w-[440px] whitespace-pre-wrap text-[16px] font-medium leading-[24px] [overflow-wrap:anywhere] [text-wrap:balance]">
          {settings.confirmationMessage || "Thanks — your response has been recorded."}
        </p>
        {settings.allowAnother !== false ? (
          <Button
            variant="outline"
            className="mt-5"
            onClick={() => {
              setAnswers({});
              setErrors({});
              setPath([0]);
              setDone(false);
            }}
          >
            Submit another response
          </Button>
        ) : null}
      </div>
    );

  if (settings.accepting === false && !preview)
    return (
      <p className="py-16 text-center text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:balance]">
        This form is no longer accepting responses.
      </p>
    );

  const send = async () => {
    setSubmitting(true);
    setFailure(null);
    // Stays busy when a redirect is taken, so the button cannot send a second response.
    let redirecting = false;
    try {
      await apiPost(`/f/${form.publicToken}/submit`, {
        answers: effectiveAnswers(questions, answers, questionIdsIn(sections, reachable)),
        turnstileToken,
        website: honeypot,
        fillToken: fillToken ?? null,
      });
      const redirect =
        settings.confirmationType === "redirect" && isHttpsUrl(settings.redirectUrl)
          ? settings.redirectUrl
          : null;
      if (redirect) {
        redirecting = true;
        location.href = redirect;
      } else setDone(true);
    } catch (err) {
      // The server spends the Turnstile token on every attempt, so ask for a fresh challenge.
      turnstileRef.current?.reset();
      const serverErrors =
        err instanceof ApiError
          ? (err.details as { errors?: Record<string, string> } | undefined)?.errors
          : undefined;
      if (serverErrors) {
        setErrors(serverErrors);
        const first = questions.find((q) => shown.has(q.id) && serverErrors[q.propertyId]);
        if (first) revealQuestion(first.id);
      } else
        setFailure(
          (err as Error).message ||
            "Your response couldn’t be sent. Check your connection and try again.",
        );
    } finally {
      if (!redirecting) setSubmitting(false);
    }
  };

  const visibleQuestions = questions.filter(
    (q) => shown.has(q.id) && byPropertyId.has(q.propertyId),
  );
  const answered = visibleQuestions.filter(
    (q) =>
      !propertyType(byPropertyId.get(q.propertyId)!.type).isEmpty(
        (answers[q.propertyId] ??
          propertyType(byPropertyId.get(q.propertyId)!.type).empty()) as never,
        byPropertyId.get(q.propertyId)!.config,
      ),
  ).length;
  const showProgress = !paged && visibleQuestions.length >= 6;

  const atEnd = !paged || resolveNext(sections, current, answers, questions) === "submit";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (honeypot) return;

    const scope = paged ? questionsOf([current]) : questions;
    const nextErrors = validate(scope);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      const first = scope.find((q) => nextErrors[q.propertyId]);
      if (first) revealQuestion(first.id);
      return;
    }

    if (!atEnd) {
      const next = resolveNext(sections, current, answers, questions);
      if (next !== "submit") {
        setPath((prev) => [...prev, next]);
        if (typeof window !== "undefined")
          window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        return;
      }
    }

    const finalErrors = validate(questionsOf(reachable));
    if (Object.keys(finalErrors).length) {
      setErrors(finalErrors);
      const owner = reachable.find((index) =>
        questionsOf([index]).some((q) => finalErrors[q.propertyId]),
      );
      if (owner !== undefined && owner !== current) setPath((prev) => [...prev, owner]);
      const first = questionsOf(reachable).find((q) => finalErrors[q.propertyId]);
      if (first) revealQuestion(first.id);
      return;
    }

    if (preview) {
      setDone(true);
      return;
    }
    await send();
  };

  const renderBlock = (block: any) => {
    if (block.type === "question") {
      const question = questions.find((q) => q.id === block.id);
      if (!question || !visible(question)) return null;
      const property = byPropertyId.get(question.propertyId);
      if (!property) return null;
      const override =
        property.type === "person"
          ? { ...question.override, members: form.members ?? [] }
          : question.override;
      const id = fieldId(question.id);
      const descriptionId = question.description ? `${id}-description` : undefined;
      return (
        <div
          key={block.id}
          id={`${id}-card`}
          className={`${CARD_CLASS} p-4 transition-shadow focus-within:shadow-[var(--shadow-card-hover)] sm:p-5`}
        >
          <div className="mb-3 flex flex-col gap-1">
            <label
              id={`${id}-label`}
              htmlFor={id}
              className="block text-[16px] font-medium leading-[22px] [overflow-wrap:anywhere]"
            >
              {question.label || property.name}
              {question.required ? (
                <>
                  <span aria-hidden className="ml-1 text-[var(--danger)]">
                    *
                  </span>
                  <span className="sr-only"> (required)</span>
                </>
              ) : null}
            </label>
            {question.description ? (
              <p
                id={descriptionId}
                className="whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
              >
                {question.description}
              </p>
            ) : null}
          </div>
          <QuestionInput
            property={property}
            value={answers[question.propertyId]}
            onChange={(value) => setAnswers((prev) => ({ ...prev, [question.propertyId]: value }))}
            placeholder={question.placeholder}
            override={override}
            error={errors[question.propertyId]}
            id={id}
            labelId={`${id}-label`}
            descriptionId={descriptionId}
            required={question.required}
          />
        </div>
      );
    }
    if (block.type === "heading")
      return (
        <h2
          key={block.id}
          className="mt-2 font-semibold leading-[1.25] [overflow-wrap:anywhere] [text-wrap:balance]"
          style={{ fontSize: block.props?.level === 1 ? 30 : block.props?.level === 2 ? 24 : 20 }}
        >
          {inlineToPlain(block.content)}
        </h2>
      );
    if (block.type === "image")
      return (
        <img
          key={block.id}
          src={block.props?.url}
          alt={block.props?.caption ?? ""}
          className="self-start rounded-[4px]"
        />
      );
    const text = inlineToPlain(block.content);
    return text ? (
      <p
        key={block.id}
        className="text-[14px] leading-[20px] text-[var(--text-secondary)] [overflow-wrap:anywhere] [text-wrap:pretty]"
      >
        {text}
      </p>
    ) : null;
  };

  return (
    <form onSubmit={submit} className="relative flex flex-col gap-3 sm:gap-4">
      {showProgress ? (
        <div
          className={`sticky top-0 z-10 -mx-1 flex items-center gap-3 px-1 py-2 ${PAGE_SURFACE}`}
        >
          <span
            role="progressbar"
            aria-label="Questions answered"
            aria-valuemin={0}
            aria-valuemax={visibleQuestions.length}
            aria-valuenow={answered}
            className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]"
          >
            <span
              className={PROGRESS_FILL_CLASS}
              style={{ width: `${(answered / visibleQuestions.length) * 100}%` }}
            />
          </span>
          <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
            {answered} of {visibleQuestions.length}
          </span>
        </div>
      ) : null}
      {paged ? <SectionHeader section={section} index={current} total={sections.length} /> : null}

      {paged ? (
        <div key={current} className="easel-fade-up flex flex-col gap-3 sm:gap-4">
          {section.blocks.map(renderBlock)}
        </div>
      ) : (
        form.document.map(renderBlock)
      )}

      <input
        type="text"
        name="website"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="absolute h-0 w-0 overflow-hidden opacity-0"
      />

      {turnstileSiteKey && !preview && !loggedIn ? (
        <TurnstileWidget
          ref={turnstileRef}
          id="easel-turnstile"
          className={atEnd ? undefined : "hidden"}
          siteKey={turnstileSiteKey}
          onToken={setTurnstileToken}
        />
      ) : null}

      {failure ? (
        <p
          role="alert"
          className="rounded-[6px] bg-[var(--color-bg-red)] px-3 py-2 text-[14px] leading-[20px] [text-wrap:pretty]"
        >
          {failure}
        </p>
      ) : null}

      {settings.anonymousResponses ? (
        <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
          Your responses are anonymous — the form owner will not see who you are.
        </p>
      ) : null}

      <div className="flex items-center gap-2 pt-1 max-sm:[&>button]:flex-1">
        {paged && path.length > 1 ? (
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={submitting}
            onClick={() => setPath((prev) => prev.slice(0, -1))}
          >
            <ArrowLeft size={14} aria-hidden /> Back
          </Button>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="min-w-[96px]"
          loading={submitting}
        >
          {atEnd ? settings.submitLabel || "Submit" : "Next"}
          {!atEnd ? <ArrowRight size={14} aria-hidden /> : null}
        </Button>
      </div>
    </form>
  );
}

function SectionHeader({
  section,
  index,
  total,
}: {
  section: FormSection;
  index: number;
  total: number;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-[12px] font-medium tabular-nums text-[var(--text-secondary)]">
          Section {index + 1} of {total}
        </span>
        <span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
          <span
            className={PROGRESS_FILL_CLASS}
            style={{ width: `${((index + 1) / total) * 100}%` }}
          />
        </span>
      </div>
      {section.title ? (
        <h2 className="text-[24px] font-semibold leading-[30px] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance]">
          {section.title}
        </h2>
      ) : null}
      {section.description ? (
        <p className="whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)] [overflow-wrap:anywhere] [text-wrap:pretty]">
          {section.description}
        </p>
      ) : null}
    </div>
  );
}
