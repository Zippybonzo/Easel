"use client";

import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { apiPost } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import { Button } from "@/ui/button";
import { ArrowLeft, ArrowRight, Check, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { QuestionInput } from "./inputs";
import { applyOverride } from "./overrides";
import { parseConditional, parseOverride } from "./question-block";
import {
  type Conditional,
  type FormSection,
  effectiveAnswers,
  evaluateConditional,
  isHttpsUrl,
  questionIdsIn,
  resolveNext,
  splitSections,
} from "./sections";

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

  useEffect(() => {
    if (!turnstileSiteKey || preview) return;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      (window as any).turnstile?.render("#easel-turnstile", {
        sitekey: turnstileSiteKey,
        callback: setTurnstileToken,
      });
    };
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [turnstileSiteKey, preview]);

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
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-bg)]">
          <Check size={20} className="text-[var(--accent)]" />
        </span>
        <p className="text-[16px]">
          {settings.confirmationMessage || "Thanks — your response has been recorded."}
        </p>
        {settings.allowAnother !== false ? (
          <Button
            variant="outline"
            size="sm"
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
      <p className="py-16 text-center text-[15px] text-[var(--text-secondary)]">
        This form is no longer accepting responses.
      </p>
    );

  const send = async () => {
    setSubmitting(true);
    setFailure(null);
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
      if (redirect) location.href = redirect;
      else setDone(true);
    } catch (err) {
      setFailure((err as Error).message);
    } finally {
      setSubmitting(false);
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
    if (Object.keys(nextErrors).length) return;

    if (!atEnd) {
      const next = resolveNext(sections, current, answers, questions);
      if (next !== "submit") {
        setPath((prev) => [...prev, next]);
        if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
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
      return (
        <div
          key={block.id}
          className="rounded-[10px] bg-[var(--bg-primary)] p-4 shadow-[var(--shadow-card)] transition-shadow focus-within:shadow-[var(--shadow-card-hover)] sm:p-5"
        >
          <label className="mb-1.5 block text-[16px] font-medium leading-snug">
            {question.label || property.name}
            {question.required ? <span className="ml-1 text-[var(--danger)]">*</span> : null}
          </label>
          {question.description ? (
            <p className="mb-2 text-[13px] text-[var(--text-secondary)]">{question.description}</p>
          ) : null}
          <QuestionInput
            property={property}
            value={answers[question.propertyId]}
            onChange={(value) => setAnswers((prev) => ({ ...prev, [question.propertyId]: value }))}
            placeholder={question.placeholder}
            override={override}
            error={errors[question.propertyId]}
          />
        </div>
      );
    }
    if (block.type === "heading")
      return (
        <h2
          key={block.id}
          className="font-semibold"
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
          className="rounded-[4px]"
        />
      );
    const text = inlineToPlain(block.content);
    return text ? (
      <p key={block.id} className="text-[15px] text-[var(--text-secondary)]">
        {text}
      </p>
    ) : null;
  };

  return (
    <form onSubmit={submit} className="relative flex flex-col gap-3 sm:gap-4">
      {showProgress ? (
        <div className="sticky top-0 z-10 -mx-1 flex items-center gap-3 bg-[var(--bg-primary)] px-1 py-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
            <span
              className="block h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ease-out"
              style={{ width: `${(answered / visibleQuestions.length) * 100}%` }}
            />
          </span>
          <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
            {answered} of {visibleQuestions.length}
          </span>
        </div>
      ) : null}
      {paged ? <SectionHeader section={section} index={current} total={sections.length} /> : null}

      {(paged ? section.blocks : form.document).map(renderBlock)}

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
        <div id="easel-turnstile" className={atEnd ? undefined : "hidden"} />
      ) : null}

      {failure ? <p className="text-[13px] text-[var(--danger)]">{failure}</p> : null}

      {settings.anonymousResponses ? (
        <p className="text-[12px] text-[var(--text-tertiary)]">
          Your responses are anonymous — the form owner will not see who you are.
        </p>
      ) : null}

      <div className="flex items-center gap-2 max-sm:[&>button]:flex-1">
        {paged && path.length > 1 ? (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => setPath((prev) => prev.slice(0, -1))}
          >
            <ArrowLeft size={15} /> Back
          </Button>
        ) : null}
        <Button type="submit" variant="primary" size="lg" disabled={submitting}>
          {submitting ? <Loader2 size={15} className="animate-spin" /> : null}
          {atEnd ? settings.submitLabel || "Submit" : "Next"}
          {!atEnd ? <ArrowRight size={15} /> : null}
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
      <div className="flex items-center gap-2">
        <span className="text-[12px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
          Section {index + 1} of {total}
        </span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
          <span
            className="block h-full rounded-full bg-[var(--accent)] transition-[width]"
            style={{ width: `${((index + 1) / total) * 100}%` }}
          />
        </span>
      </div>
      {section.title ? <h2 className="text-[24px] font-semibold">{section.title}</h2> : null}
      {section.description ? (
        <p className="text-[15px] text-[var(--text-secondary)]">{section.description}</p>
      ) : null}
    </div>
  );
}
