"use client";

import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { apiPost } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import { Button } from "@/ui/button";
import { Check, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { QuestionInput } from "./inputs";
import { parseConditional, parseOverride } from "./question-block";

export type FormPayload = {
  viewId: string;
  databaseId: string;
  document: any[];
  settings: any;
  publicToken: string;
  properties: PropertyDTO[];
};

type Question = {
  id: string;
  propertyId: string;
  label: string;
  description?: string;
  required: boolean;
  placeholder?: string;
  override: Record<string, any>;
  conditional: any;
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

function shouldShow(
  question: Question,
  answers: Record<string, unknown>,
  questions: Question[],
): boolean {
  if (!question.conditional?.rules?.length) return true;
  const results = question.conditional.rules.map((rule: any) => {
    const source = questions.find((q) => q.id === rule.questionId);
    if (!source) return true;
    const value = answers[source.propertyId];
    const empty =
      value === null ||
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && !value.length);
    switch (rule.operator) {
      case "is":
        return Array.isArray(value) ? value.includes(rule.value) : value === rule.value;
      case "is_not":
        return Array.isArray(value) ? !value.includes(rule.value) : value !== rule.value;
      case "contains":
        return String(value ?? "").includes(String(rule.value ?? ""));
      case "is_empty":
        return empty;
      case "is_not_empty":
        return !empty;
      default:
        return true;
    }
  });
  return question.conditional.match === "any" ? results.some(Boolean) : results.every(Boolean);
}

export function FormRuntime({
  form,
  preview,
  turnstileSiteKey,
  loggedIn,
}: {
  form: FormPayload;
  preview?: boolean;
  turnstileSiteKey?: string | null;
  loggedIn?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");

  const questions = useMemo(() => extractQuestions(form.document), [form.document]);
  const byPropertyId = useMemo(
    () => new Map(form.properties.map((p) => [p.id, p])),
    [form.properties],
  );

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
              setDone(false);
            }}
          >
            Submit another response
          </Button>
        ) : null}
      </div>
    );

  if (settings.accepting === false)
    return (
      <p className="py-16 text-center text-[15px] text-[var(--text-secondary)]">
        This form is no longer accepting responses.
      </p>
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (honeypot) return;
    const nextErrors: Record<string, string> = {};
    for (const question of questions) {
      if (!shouldShow(question, answers, questions)) continue;
      const property = byPropertyId.get(question.propertyId);
      if (!property) continue;
      const core = propertyType(property.type);
      const value = answers[question.propertyId] ?? core.empty();
      const validated = core.validate(value, property.config);
      if (!validated.ok) nextErrors[question.propertyId] = validated.error;
      else if (question.required && core.isEmpty(validated.value, property.config))
        nextErrors[question.propertyId] = "This question is required";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (preview) {
      setDone(true);
      return;
    }

    setSubmitting(true);
    setFailure(null);
    try {
      await apiPost(`/f/${form.publicToken}/submit`, { answers, turnstileToken });
      if (settings.confirmationType === "redirect" && settings.redirectUrl)
        location.href = settings.redirectUrl;
      else setDone(true);
    } catch (err) {
      setFailure((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {form.document.map((block: any) => {
        if (block.type === "question") {
          const question = questions.find((q) => q.id === block.id);
          if (!question || !shouldShow(question, answers, questions)) return null;
          const property = byPropertyId.get(question.propertyId);
          if (!property) return null;
          return (
            <div key={block.id}>
              <label className="mb-1.5 block text-[16px] font-medium">
                {question.label || property.name}
                {question.required ? <span className="ml-1 text-[var(--danger)]">*</span> : null}
              </label>
              {question.description ? (
                <p className="mb-1.5 text-[13px] text-[var(--text-secondary)]">
                  {question.description}
                </p>
              ) : null}
              <QuestionInput
                property={property}
                value={answers[question.propertyId]}
                onChange={(value) =>
                  setAnswers((prev) => ({ ...prev, [question.propertyId]: value }))
                }
                placeholder={question.placeholder}
                override={question.override}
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
              style={{
                fontSize: block.props?.level === 1 ? 30 : block.props?.level === 2 ? 24 : 20,
              }}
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
      })}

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

      {turnstileSiteKey && !preview && !loggedIn ? <div id="easel-turnstile" /> : null}

      {failure ? <p className="text-[13px] text-[var(--danger)]">{failure}</p> : null}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="self-start"
        disabled={submitting}
      >
        {submitting ? <Loader2 size={15} className="animate-spin" /> : null}
        {settings.submitLabel || "Submit"}
      </Button>
    </form>
  );
}
