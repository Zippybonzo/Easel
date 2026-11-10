"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Check } from "@/ui/icons";
import { Checkbox, Input, Textarea } from "@/ui/inputs";
import { useMemo, useState } from "react";
import { type PublicForm, type PublicFormField, visibleQuestions } from "../../forms";
import type { BaseField } from "../../types";
import { normaliseDate, parseNumberText } from "../../values";

const asField = (q: PublicFormField): BaseField => ({
  id: q.fieldId,
  tableId: "",
  name: q.label,
  type: q.type,
  config: q.config,
  position: 0,
});

function Question({
  q,
  value,
  onChange,
  error,
}: { q: PublicFormField; value: unknown; onChange: (v: unknown) => void; error?: string }) {
  const options = q.config.options ?? [];
  let control: React.ReactNode;
  switch (q.type) {
    case "long_text":
      control = (
        <Textarea
          rows={4}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
      break;
    case "checkbox":
      control = (
        <label className="flex items-center gap-2 text-[14px]">
          <Checkbox checked={value === true} onCheckedChange={(v) => onChange(v)} /> Yes
        </label>
      );
      break;
    case "single_select":
      control = (
        <div className="flex flex-col gap-1">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => onChange(value === o.id ? null : o.id)}
              className={cn(
                "easel-hover flex h-9 items-center gap-2 rounded-[8px] px-2.5 text-left shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                value === o.id && "shadow-[inset_0_0_0_2px_var(--accent)]",
              )}
            >
              <Chip color={o.color}>{o.name}</Chip>
              {value === o.id ? <Check size={14} className="ml-auto text-[var(--accent)]" /> : null}
            </button>
          ))}
        </div>
      );
      break;
    case "multi_select": {
      const list = (value as string[]) ?? [];
      control = (
        <div className="flex flex-wrap gap-1.5">
          {options.map((o) => {
            const on = list.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? list.filter((x) => x !== o.id) : [...list, o.id])}
                className={cn(
                  "rounded-[6px] p-0.5",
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
        <div className="flex gap-1">
          {Array.from({ length: max }, (_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`${i + 1} of ${max}`}
              onClick={() => onChange(value === i + 1 ? null : i + 1)}
              className={cn(
                "text-[22px] leading-none",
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
          className="h-9 w-[220px]"
        />
      );
      break;
    case "number":
    case "currency":
    case "percent":
      control = (
        <Input
          inputMode="decimal"
          value={
            value === null || value === undefined
              ? ""
              : String(q.type === "percent" ? Number(value) * 100 : value)
          }
          onChange={(e) => {
            const n = parseNumberText(e.target.value);
            onChange(
              e.target.value === ""
                ? null
                : n === null
                  ? e.target.value
                  : q.type === "percent"
                    ? n / 100
                    : n,
            );
          }}
          className="h-9 w-[220px]"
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
      <label className="text-[15px] font-medium">
        {q.label}
        {q.required ? <span className="ml-0.5 text-[var(--danger)]">*</span> : null}
      </label>
      {q.help ? <p className="-mt-1 text-[13px] text-[var(--text-secondary)]">{q.help}</p> : null}
      {control}
      {error ? <p className="text-[13px] text-[var(--danger)]">{error}</p> : null}
    </div>
  );
}

/** Renders a base form; the public page and the builder's preview both use it. */
export function FormRenderer({
  form,
  initial,
  onSubmit,
  preview,
  footer,
}: {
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
      <div className="mx-auto w-full max-w-[640px] px-6 py-16 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-bg-green)] text-[var(--color-text-green)]">
          <Check size={22} />
        </div>
        <p className="whitespace-pre-wrap text-[16px]">{done}</p>
        <Button
          className="mt-6"
          variant="subtle"
          onClick={() => {
            setDone(null);
            setAnswers({});
          }}
        >
          Submit another response
        </Button>
      </div>
    );

  return (
    <form
      className="mx-auto w-full max-w-[640px] pb-16"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await onSubmit(answers);
          if (!res.ok) setErrors(res.errors ?? {});
          else if (res.redirectUrl && !preview) window.location.assign(res.redirectUrl);
          else setDone(res.thankYou ?? form.thankYou);
        } finally {
          setBusy(false);
        }
      }}
    >
      {cover ? (
        <div
          className="h-[120px] rounded-b-[14px] sm:rounded-[14px]"
          style={{ background: `var(--color-bg-${cover})` }}
        />
      ) : null}
      <div className="px-6 pt-8">
        <h1 className="text-[30px] font-bold leading-tight">{form.title || "Untitled form"}</h1>
        {form.description ? (
          <p className="mt-2 whitespace-pre-wrap text-[15px] text-[var(--text-secondary)]">
            {form.description}
          </p>
        ) : null}
        <div className="mt-8 flex flex-col gap-6">
          {visible.map((q) => (
            <div key={q.fieldId} className="easel-fade-up">
              <Question
                q={q}
                value={answers[q.fieldId]}
                error={errors[q.fieldId]}
                onChange={(v) => setAnswers((a) => ({ ...a, [q.fieldId]: v }))}
              />
            </div>
          ))}
          {!visible.length ? (
            <p className="text-[14px] text-[var(--text-tertiary)]">
              This form has no questions yet.
            </p>
          ) : null}
        </div>
        {footer}
        {errors._form ? (
          <p className="mt-6 text-[14px] text-[var(--danger)]">{errors._form}</p>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-8"
          loading={busy}
          disabled={!visible.length}
        >
          {form.submitLabel || "Submit"}
        </Button>
      </div>
    </form>
  );
}
