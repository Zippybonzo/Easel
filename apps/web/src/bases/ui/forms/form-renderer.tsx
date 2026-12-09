"use client";

import { cn } from "@/lib/cn";
import { prefersReducedMotion } from "@/lib/motion";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Check } from "@/ui/icons";
import { Checkbox, Input, Select, Textarea } from "@/ui/inputs";
import { useId, useMemo, useState } from "react";
import { type PublicForm, type PublicFormField, visibleQuestions } from "../../forms";
import type { BaseField } from "../../types";
import { normaliseDate, parseNumberText } from "../../values";

/** The "nothing chosen" entry of a single select shown as a menu. */
const NO_OPTION = "__none";

const asField = (q: PublicFormField): BaseField => ({
  id: q.fieldId,
  tableId: "",
  name: q.label,
  type: q.type,
  config: q.config,
  position: 0,
});

/** Shows a stored number rounded to six decimals, so 0.07 * 100 reads as 7 and not 7.000000000000001. */
const roundDisplay = (n: number) => String(Math.round(n * 1e6) / 1e6);

function displayOf(value: unknown, percent: boolean): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return roundDisplay(percent ? value * 100 : value);
  return String(value);
}

/** The value the typed text stands for: null when empty, the raw text while it does not parse. */
function valueOfText(text: string, percent: boolean): unknown {
  if (text === "") return null;
  const n = parseNumberText(text);
  if (n === null) return text;
  return percent ? n / 100 : n;
}

/**
 * A number field that keeps what the person typed. "-", "." and "1." are not numbers yet,
 * so the text stays as typed and only the stored value falls back to the raw text.
 */
function NumericInput({
  value,
  percent,
  onChange,
  ...rest
}: {
  value: unknown;
  percent: boolean;
  onChange: (v: unknown) => void;
} & Omit<React.ComponentProps<typeof Input>, "value" | "onChange">) {
  const [text, setText] = useState(() => displayOf(value, percent));
  const [seen, setSeen] = useState(value);
  // The value changed from outside the field (a reset, a prefill): show it unless the text already means it.
  if (value !== seen) {
    setSeen(value);
    if (valueOfText(text, percent) !== value) setText(displayOf(value, percent));
  }
  return (
    <Input
      {...rest}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        onChange(valueOfText(next, percent));
      }}
    />
  );
}

/** One question with its control; also used to edit a record's field inside an app. */
export function Question({
  q,
  value,
  onChange,
  error,
  compact,
}: {
  q: PublicFormField;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
  /** A field of a record rather than a question of a form: a smaller, quieter label. */
  compact?: boolean;
}) {
  const options = q.config.options ?? [];
  const id = useId();
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const described = error ? errorId : undefined;
  let control: React.ReactNode;
  switch (q.type) {
    case "long_text":
      control = (
        <Textarea
          id={id}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          rows={4}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
      break;
    case "checkbox":
      control = (
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
        >
          <label className="flex min-h-7 w-fit cursor-pointer items-center gap-2 text-[14px]">
            <Checkbox id={id} checked={value === true} onCheckedChange={(v) => onChange(v)} />
            Yes
          </label>
        </div>
      );
      break;
    case "single_select":
      // Editing a record's field, a menu takes one line where a list of options takes five.
      control = compact ? (
        <Select
          value={typeof value === "string" && value ? value : NO_OPTION}
          onValueChange={(v) => onChange(v === NO_OPTION ? null : v)}
          aria-labelledby={labelId}
          options={[
            { value: NO_OPTION, label: <span className="text-[var(--text-tertiary)]">None</span> },
            ...options.map((o) => ({ value: o.id, label: <Chip color={o.color}>{o.name}</Chip> })),
          ]}
          className="h-9 w-full max-w-[320px] justify-between shadow-[inset_0_0_0_1px_var(--border-strong)]"
        />
      ) : (
        <div
          className="flex flex-col gap-1"
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
        >
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              aria-pressed={value === o.id}
              onClick={() => onChange(value === o.id ? null : o.id)}
              className={cn(
                "easel-hover flex h-9 items-center gap-2 rounded-[6px] px-2.5 text-left hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
                value === o.id
                  ? "shadow-[inset_0_0_0_2px_var(--accent)]"
                  : "shadow-[inset_0_0_0_1px_var(--border-strong)]",
              )}
            >
              <span className="flex min-w-0 flex-1">
                <Chip color={o.color}>{o.name}</Chip>
              </span>
              {value === o.id ? (
                <Check size={14} aria-hidden className="shrink-0 text-[var(--accent)]" />
              ) : null}
            </button>
          ))}
        </div>
      );
      break;
    case "multi_select": {
      const list = (value as string[]) ?? [];
      control = (
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
        >
          {options.map((o) => {
            const on = list.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? list.filter((x) => x !== o.id) : [...list, o.id])}
                className={cn(
                  "flex max-w-full rounded-[4px] p-0.5 transition-opacity",
                  on ? "ring-2 ring-[var(--accent)]" : "opacity-70 hover:opacity-100",
                )}
              >
                <Chip color={o.color}>{o.name}</Chip>
              </button>
            );
          })}
        </div>
      );
      break;
    }
    case "rating": {
      const max = q.config.max ?? 5;
      control = (
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
        >
          {Array.from({ length: max }, (_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`${i + 1} of ${max}`}
              aria-pressed={value === i + 1}
              onClick={() => onChange(value === i + 1 ? null : i + 1)}
              className={cn(
                "easel-hover easel-press rounded-[4px] text-[22px] leading-none",
                Number(value ?? 0) > i
                  ? "text-[var(--color-text-yellow)]"
                  : "text-[var(--text-quaternary)]",
              )}
            >
              ★
            </button>
          ))}
        </div>
      );
      break;
    }
    case "date":
      control = (
        <Input
          id={id}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          type={q.config.includeTime ? "datetime-local" : "date"}
          value={
            typeof value === "string"
              ? q.config.includeTime
                ? value.slice(0, 16)
                : value.slice(0, 10)
              : ""
          }
          onChange={(e) =>
            onChange(e.target.value ? normaliseDate(e.target.value, !!q.config.includeTime) : null)
          }
          className="h-9 w-[220px] max-w-full"
        />
      );
      break;
    case "number":
    case "currency":
    case "percent":
      control = (
        <NumericInput
          id={id}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          percent={q.type === "percent"}
          value={value}
          onChange={onChange}
          className="h-9 w-[220px] max-w-full tabular-nums"
          placeholder={
            q.type === "currency"
              ? (q.config.symbol ?? "$")
              : q.type === "percent"
                ? "%"
                : undefined
          }
        />
      );
      break;
    default:
      control = (
        <Input
          id={id}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          type={
            q.type === "email"
              ? "email"
              : q.type === "url"
                ? "url"
                : q.type === "phone"
                  ? "tel"
                  : "text"
          }
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          className="h-9"
        />
      );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label
        id={labelId}
        htmlFor={id}
        className={cn(
          "[overflow-wrap:anywhere]",
          compact
            ? "text-[13px] leading-[18px] text-[var(--text-secondary)]"
            : "text-[16px] font-medium leading-[22px]",
        )}
      >
        {q.label}
        {q.required ? (
          <>
            <span aria-hidden className="ml-0.5 text-[var(--danger)]">
              *
            </span>
            <span className="sr-only"> (required)</span>
          </>
        ) : null}
      </label>
      {q.help ? (
        <p className="-mt-1 whitespace-pre-wrap text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {q.help}
        </p>
      ) : null}
      {control}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[13px] leading-[18px] text-[var(--danger-text)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Scrolls a question into view and puts focus on its first control. */
function focusQuestion(fieldId: string) {
  requestAnimationFrame(() => {
    const card = document.getElementById(`q-${fieldId}`);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    card
      .querySelector<HTMLElement>("input:not([type=hidden]), textarea, button")
      ?.focus({ preventScroll: true });
  });
}

/** A required question with no answer yet (a checkbox counts only when ticked). */
function isBlank(q: PublicFormField, value: unknown): boolean {
  if (q.type === "checkbox") return value !== true;
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** Renders a base form; the public page and the builder's preview both use it. */
export function FormRenderer({
  form,
  initial,
  onSubmit,
  preview,
  footer,
  embedded,
  hideTitle,
}: {
  /** Inside an app page or a dialog: no cover, a smaller title, no page margins. */
  embedded?: boolean;
  /** Embedded under a page that already says what the form is for. */
  hideTitle?: boolean;
  form: PublicForm;
  initial?: Record<string, unknown>;
  onSubmit: (answers: Record<string, unknown>) => Promise<{
    ok: boolean;
    errors?: Record<string, string>;
    thankYou?: string;
    redirectUrl?: string | null;
  }>;
  preview?: boolean;
  footer?: React.ReactNode;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>(() => ({
    ...Object.fromEntries(
      form.fields.filter((q) => q.defaultValue !== null).map((q) => [q.fieldId, q.defaultValue]),
    ),
    ...(initial ?? {}),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const fields = useMemo(
    () => new Map(form.fields.map((q) => [q.fieldId, asField(q)])),
    [form.fields],
  );
  const visible = visibleQuestions(form, answers, fields);
  const cover = form.cover && form.cover !== "none" ? form.cover : null;

  if (done !== null)
    return (
      <div
        className={cn(
          "easel-fade mx-auto w-full max-w-[640px] px-6 text-center",
          embedded ? "py-10" : "py-16",
        )}
      >
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-bg-green)] text-[var(--color-text-green)]">
          <Check size={16} aria-hidden className="easel-check" />
        </div>
        <p role="status" className="whitespace-pre-wrap text-[16px] leading-6 [text-wrap:balance]">
          {done}
        </p>
        <Button
          className="mt-6"
          variant="subtle"
          onClick={() => {
            setDone(null);
            setAnswers({});
            setErrors({});
          }}
        >
          Submit another response
        </Button>
      </div>
    );

  return (
    <form
      className={cn("mx-auto w-full max-w-[640px]", embedded ? "pb-5" : "pb-16")}
      onSubmit={async (e) => {
        e.preventDefault();
        const missing: Record<string, string> = {};
        for (const q of visible)
          if (q.required && isBlank(q, answers[q.fieldId]))
            missing[q.fieldId] = "This question is required";
        if (Object.keys(missing).length) {
          setErrors(missing);
          const first = visible.find((q) => missing[q.fieldId]);
          if (first) focusQuestion(first.fieldId);
          return;
        }
        setBusy(true);
        let redirecting = false;
        try {
          const res = await onSubmit(answers);
          if (!res.ok) {
            const nextErrors = res.errors ?? {};
            setErrors(nextErrors);
            const first = visible.find((q) => nextErrors[q.fieldId]);
            if (first) focusQuestion(first.fieldId);
          } else if (res.redirectUrl && !preview) {
            redirecting = true;
            window.location.assign(res.redirectUrl);
          } else setDone(res.thankYou ?? form.thankYou);
        } finally {
          if (!redirecting) setBusy(false);
        }
      }}
    >
      {cover && !embedded ? (
        <div
          aria-hidden
          className="h-[120px] rounded-b-[8px] sm:rounded-[8px]"
          style={{ background: `var(--color-bg-${cover})` }}
        />
      ) : null}
      <div className={embedded ? "px-5 pt-5" : "px-6 pt-8"}>
        {hideTitle ? null : embedded ? (
          <h2 className="text-[20px] font-semibold leading-[1.25] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance]">
            {form.title || "Untitled form"}
          </h2>
        ) : (
          <h1 className="text-[28px] font-bold leading-[1.2] [overflow-wrap:anywhere] [text-wrap:balance]">
            {form.title || "Untitled form"}
          </h1>
        )}
        {form.description && !hideTitle ? (
          <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {form.description}
          </p>
        ) : null}
        <div
          className={cn(
            "flex flex-col",
            hideTitle ? "gap-5" : embedded ? "mt-5 gap-5" : "mt-8 gap-6",
          )}
        >
          {visible.map((q) => (
            <div key={q.fieldId} id={`q-${q.fieldId}`} className="easel-fade-up">
              <Question
                q={q}
                value={answers[q.fieldId]}
                error={errors[q.fieldId]}
                onChange={(v) => setAnswers((a) => ({ ...a, [q.fieldId]: v }))}
              />
            </div>
          ))}
          {!visible.length ? (
            <p className="text-[14px] text-[var(--text-secondary)]">
              This form has no questions yet.
            </p>
          ) : null}
        </div>
        {footer}
        {errors._form ? (
          <p role="alert" className="mt-6 text-[14px] text-[var(--danger-text)]">
            {errors._form}
          </p>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className={embedded ? "mt-6" : "mt-8"}
          loading={busy}
          disabled={!visible.length}
        >
          {form.submitLabel || "Submit"}
        </Button>
      </div>
    </form>
  );
}
