"use client";

import type { PropertyDTO } from "@/database/types";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { type UploadPhase, uploadFile } from "@/lib/upload";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Loader2, Paperclip, X } from "@/ui/icons";
import { Checkbox, Input, RadioGroup, Select, Slider, Switch, Textarea } from "@/ui/inputs";
import { useEffect, useRef, useState } from "react";

/** Answer fields are a step taller than app inputs, so they are easy to hit on a phone. */
const FIELD_CLASS = "h-9 px-2.5";
const SELECT_CLASS =
  "h-9 w-full justify-between bg-[var(--bg-input)] px-2.5 shadow-[inset_0_0_0_1px_var(--border)] [&>span:first-child]:min-w-0 [&>span:first-child]:truncate";
const CHOICE_ROW_CLASS = "flex min-h-7 cursor-pointer items-center gap-2 text-[14px]";

type FieldA11y = {
  id?: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
  "aria-required"?: true;
};

function dateInputValue(iso: string, withTime: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (!withTime) return date.toISOString().slice(0, 10);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function LongAnswer({
  value,
  rows,
  disabled,
  placeholder,
  onChange,
  field,
}: {
  value: string;
  rows: number;
  disabled?: boolean;
  placeholder?: string;
  onChange: (text: string) => void;
  field?: FieldA11y;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, rows * 22 + 12)}px`;
  }, [value, rows]);

  return (
    <Textarea
      ref={ref}
      rows={rows}
      disabled={disabled}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="resize-none px-2.5 leading-[1.5]"
      {...field}
    />
  );
}

export function QuestionInput({
  property,
  value,
  onChange,
  placeholder,
  override,
  disabled,
  error,
  id,
  labelId,
  descriptionId,
  required,
}: {
  property: PropertyDTO;
  value: unknown;
  onChange: (value: unknown) => void;
  placeholder?: string;
  override?: Record<string, any>;
  disabled?: boolean;
  error?: string | null;
  /** Given to the control when there is a single one, so the question's label can point at it. */
  id?: string;
  /** The question's label; names the group when the answer is a set of controls. */
  labelId?: string;
  descriptionId?: string;
  required?: boolean;
}) {
  const options = property.options ?? [];
  const display = override?.display;
  const errorId = error && id ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;
  const field: FieldA11y = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    "aria-required": required ? true : undefined,
  };
  // Dropdowns, chips, checkboxes and uploads have no single labelable control: name the group.
  const grouped = !(
    ["title", "text", "date", "url", "email", "phone"].includes(property.type) ||
    (property.type === "number" && override?.display !== "slider")
  );

  const input = (() => {
    switch (property.type) {
      case "title":
      case "text":
        return override?.multiline ? (
          <LongAnswer
            rows={Number(override.rows) > 0 ? Number(override.rows) : 4}
            disabled={disabled}
            placeholder={placeholder || "Type your answer…"}
            value={inlineToPlain(value)}
            onChange={(text) => onChange(plainToInline(text))}
            field={field}
          />
        ) : (
          <Input
            {...field}
            className={FIELD_CLASS}
            disabled={disabled}
            placeholder={placeholder || "Type your answer…"}
            value={inlineToPlain(value)}
            onChange={(e) => onChange(plainToInline(e.target.value))}
          />
        );

      case "number":
        return override?.display === "slider" &&
          Number.isFinite(override?.min) &&
          Number.isFinite(override?.max) ? (
          <div className="flex items-center gap-3">
            <Slider
              min={override.min}
              max={override.max}
              step={override.step ?? 1}
              value={Number(value ?? override.min)}
              onValueChange={onChange}
            />
            <span className="w-10 shrink-0 text-right text-[14px] tabular-nums">
              {String(value ?? "")}
            </span>
          </div>
        ) : (
          <Input
            {...field}
            type="number"
            inputMode="decimal"
            className={FIELD_CLASS}
            disabled={disabled}
            min={Number.isFinite(override?.min) ? override?.min : undefined}
            max={Number.isFinite(override?.max) ? override?.max : undefined}
            placeholder={placeholder || "0"}
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
          />
        );

      case "select":
      case "status":
        return display === "chips" ? (
          <div className="flex flex-wrap gap-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                disabled={disabled}
                aria-pressed={value === o.id}
                onClick={() => onChange(value === o.id ? "" : o.id)}
                className={chipChoiceClass(value === o.id)}
              >
                <Chip color={o.color}>{o.name}</Chip>
              </button>
            ))}
          </div>
        ) : display === "radio" ? (
          <RadioGroup
            value={String(value ?? "")}
            onValueChange={onChange}
            options={options.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : (
          <Select
            className={SELECT_CLASS}
            value={String(value ?? "")}
            onValueChange={onChange}
            placeholder={placeholder || "Select an option"}
            disabled={disabled}
            options={options.map((o) => ({ value: o.id, label: o.name }))}
          />
        );

      case "multi_select": {
        const selected = (value as string[]) ?? [];
        const limit = Number(override?.maxSelections) > 0 ? Number(override?.maxSelections) : null;
        const full = limit !== null && selected.length >= limit;
        const limitHint =
          limit !== null ? (
            <span className="basis-full text-[12px] text-[var(--text-tertiary)]">
              Choose up to {limit}
            </span>
          ) : null;
        return display === "checkboxes" ? (
          <div className="flex flex-col">
            {options.map((o) => (
              <label key={o.id} className={CHOICE_ROW_CLASS}>
                <Checkbox
                  disabled={disabled || (full && !selected.includes(o.id))}
                  checked={selected.includes(o.id)}
                  onCheckedChange={(v) =>
                    onChange(v ? [...selected, o.id] : selected.filter((s) => s !== o.id))
                  }
                />
                {o.name}
              </label>
            ))}
            {limitHint ? <span className="mt-1 flex">{limitHint}</span> : null}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                aria-pressed={selected.includes(o.id)}
                disabled={disabled || (full && !selected.includes(o.id))}
                onClick={() =>
                  onChange(
                    selected.includes(o.id)
                      ? selected.filter((s) => s !== o.id)
                      : [...selected, o.id],
                  )
                }
                className={chipChoiceClass(selected.includes(o.id))}
              >
                <Chip color={o.color}>{o.name}</Chip>
              </button>
            ))}
            {limitHint}
          </div>
        );
      }

      case "date": {
        const v = value as { start?: string; hasTime?: boolean } | null;
        return (
          <Input
            {...field}
            type={override?.withTime ? "datetime-local" : "date"}
            className={`${FIELD_CLASS} max-w-[240px]`}
            disabled={disabled}
            value={v?.start ? dateInputValue(v.start, !!override?.withTime) : ""}
            onChange={(e) =>
              onChange(
                e.target.value
                  ? { start: new Date(e.target.value).toISOString(), hasTime: !!override?.withTime }
                  : null,
              )
            }
          />
        );
      }

      case "checkbox":
        return (
          <label className={CHOICE_ROW_CLASS}>
            <Checkbox checked={!!value} onCheckedChange={onChange} disabled={disabled} />
            {placeholder || "Yes"}
          </label>
        );

      case "url":
      case "email":
      case "phone":
        return (
          <Input
            {...field}
            type={property.type === "email" ? "email" : property.type === "phone" ? "tel" : "url"}
            autoComplete={
              property.type === "email" ? "email" : property.type === "phone" ? "tel" : "url"
            }
            autoCapitalize="none"
            spellCheck={false}
            className={FIELD_CLASS}
            disabled={disabled}
            placeholder={
              placeholder ||
              (property.type === "email"
                ? "you@example.com"
                : property.type === "url"
                  ? "https://example.com"
                  : "")
            }
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case "person":
        return (
          <Select
            className={SELECT_CLASS}
            value={((value as string[]) ?? [])[0] ?? ""}
            onValueChange={(v) => onChange(v ? [v] : [])}
            placeholder="Select a person"
            disabled={disabled}
            options={(override?.members ?? []).map((m: any) => ({ value: m.id, label: m.name }))}
          />
        );

      case "files":
        return (
          <FileQuestion value={value} onChange={onChange} override={override} disabled={disabled} />
        );

      default:
        return (
          <Input
            {...field}
            className={FIELD_CLASS}
            disabled={disabled}
            placeholder={placeholder}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        );
    }
  })();

  return (
    <div
      role={grouped ? "group" : undefined}
      aria-labelledby={grouped ? labelId : undefined}
      aria-describedby={grouped ? describedBy : undefined}
    >
      {input}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 text-[13px] leading-[18px] text-[var(--danger-text)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A chip offered as a choice: dimmed until picked, then ringed so the pick is unmistakable. */
const chipChoiceClass = (picked: boolean) =>
  `easel-tap-target inline-flex rounded-[4px] transition-[opacity,box-shadow] disabled:pointer-events-none ${
    picked ? "shadow-[0_0_0_2px_var(--accent)]" : "opacity-60 hover:opacity-100"
  }`;

function FileQuestion({
  value,
  onChange,
  override,
  disabled,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  override?: Record<string, any>;
  disabled?: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [phase, setPhase] = useState<UploadPhase>("preparing");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const cancelRef = useRef<AbortController | null>(null);
  const ids = (value as string[]) ?? [];
  const maxCount = override?.maxCount ?? 5;
  const maxSize = override?.maxSizeBytes ?? 25 * 1024 * 1024;
  const maxMb = Math.round(maxSize / 1024 / 1024);

  return (
    <div className="flex flex-col gap-1.5">
      {ids.map((id) => {
        const name = names[id] ?? "Attached file";
        return (
          <span key={id} className="flex min-h-7 min-w-0 items-center gap-2 text-[14px]">
            <Paperclip size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {!disabled ? (
              <button
                type="button"
                className={iconButtonSmClass}
                onClick={() => onChange(ids.filter((i) => i !== id))}
                aria-label={`Remove ${name}`}
              >
                <X size={14} aria-hidden />
              </button>
            ) : null}
          </span>
        );
      })}
      {uploading ? (
        <div
          role="status"
          aria-busy
          className="flex min-h-11 items-center gap-2 rounded-[6px] border border-dashed border-[var(--border-strong)] px-3 text-[14px] text-[var(--text-secondary)]"
        >
          <Loader2 size={14} className="easel-spin shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {phase === "uploading" ? "Uploading…" : "Preparing…"}
          </span>
          {/* Hashing cannot be interrupted, so Cancel waits until the bytes are moving. */}
          {phase === "uploading" ? (
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={() => cancelRef.current?.abort()}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : ids.length < maxCount && !disabled ? (
        <label className="easel-hover flex min-h-11 cursor-pointer items-center gap-2 rounded-[6px] border border-dashed border-[var(--border-strong)] px-3 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] has-focus-visible:border-solid has-focus-visible:border-[var(--accent)] has-focus-visible:shadow-[var(--shadow-focus)]">
          <Paperclip size={14} className="shrink-0" aria-hidden />
          {ids.length ? "Add another file" : "Add a file"}
          <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">
            Up to {maxCount} {maxCount === 1 ? "file" : "files"} · {maxMb} MB each
          </span>
          <input
            type="file"
            data-bare
            className="sr-only"
            accept={override?.accept?.join(",")}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setUploadError(null);
              if (file.size > maxSize) {
                setUploadError(`That file is too large. Files must be under ${maxMb} MB.`);
                e.target.value = "";
                return;
              }
              const controller = new AbortController();
              cancelRef.current = controller;
              setPhase("preparing");
              setUploading(true);
              try {
                const id = await uploadFile(file, {
                  signal: controller.signal,
                  onPhase: setPhase,
                });
                setNames((prev) => ({ ...prev, [id]: file.name }));
                onChange([...ids, id]);
              } catch (err) {
                // A cancelled upload is not an error: the person chose to stop it.
                if (!controller.signal.aborted)
                  setUploadError(
                    (err as Error).message ||
                      "The upload failed. Check your connection and try again.",
                  );
              } finally {
                cancelRef.current = null;
                setUploading(false);
                e.target.value = "";
              }
            }}
          />
        </label>
      ) : null}
      {uploadError ? (
        <p role="alert" className="text-[13px] leading-[18px] text-[var(--danger-text)]">
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
