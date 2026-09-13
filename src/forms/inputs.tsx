"use client";

import type { PropertyDTO } from "@/database/types";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { uploadFile } from "@/lib/upload";
import { Chip } from "@/ui/chip";
import { Checkbox, Input, RadioGroup, Select, Slider, Switch, Textarea } from "@/ui/inputs";
import { Loader2, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

function LongAnswer({
  value,
  rows,
  disabled,
  placeholder,
  onChange,
}: {
  value: string;
  rows: number;
  disabled?: boolean;
  placeholder?: string;
  onChange: (text: string) => void;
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
      className="resize-none leading-[1.5]"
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
}: {
  property: PropertyDTO;
  value: unknown;
  onChange: (value: unknown) => void;
  placeholder?: string;
  override?: Record<string, any>;
  disabled?: boolean;
  error?: string | null;
}) {
  const options = property.options ?? [];
  const display = override?.display;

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
          />
        ) : (
          <Input
            disabled={disabled}
            placeholder={placeholder || "Type your answer…"}
            value={inlineToPlain(value)}
            onChange={(e) => onChange(plainToInline(e.target.value))}
          />
        );

      case "number":
        return override?.min !== undefined && override?.max !== undefined ? (
          <div className="flex items-center gap-3">
            <Slider
              min={override.min}
              max={override.max}
              step={override.step ?? 1}
              value={Number(value ?? override.min)}
              onValueChange={onChange}
            />
            <span className="w-10 text-right text-[14px] tabular-nums">{String(value ?? "")}</span>
          </div>
        ) : (
          <Input
            type="number"
            disabled={disabled}
            placeholder={placeholder || "0"}
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
          />
        );

      case "select":
      case "status":
        return display === "radio" ? (
          <RadioGroup
            value={String(value ?? "")}
            onValueChange={onChange}
            options={options.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : (
          <Select
            className="w-full border border-[var(--border-strong)]"
            value={String(value ?? "")}
            onValueChange={onChange}
            placeholder={placeholder || "Select an option"}
            disabled={disabled}
            options={options.map((o) => ({ value: o.id, label: o.name }))}
          />
        );

      case "multi_select": {
        const selected = (value as string[]) ?? [];
        return display === "checkboxes" ? (
          <div className="flex flex-col gap-1.5">
            {options.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-[14px]">
                <Checkbox
                  disabled={disabled}
                  checked={selected.includes(o.id)}
                  onCheckedChange={(v) =>
                    onChange(v ? [...selected, o.id] : selected.filter((s) => s !== o.id))
                  }
                />
                {o.name}
              </label>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange(
                    selected.includes(o.id)
                      ? selected.filter((s) => s !== o.id)
                      : [...selected, o.id],
                  )
                }
                className={selected.includes(o.id) ? "opacity-100" : "opacity-50"}
              >
                <Chip color={o.color}>{o.name}</Chip>
              </button>
            ))}
          </div>
        );
      }

      case "date": {
        const v = value as { start?: string; hasTime?: boolean } | null;
        return (
          <Input
            type={override?.withTime ? "datetime-local" : "date"}
            disabled={disabled}
            value={
              v?.start ? new Date(v.start).toISOString().slice(0, override?.withTime ? 16 : 10) : ""
            }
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
          <label className="flex items-center gap-2 text-[14px]">
            <Checkbox checked={!!value} onCheckedChange={onChange} disabled={disabled} />
            {placeholder || "Yes"}
          </label>
        );

      case "url":
      case "email":
      case "phone":
        return (
          <Input
            type={property.type === "email" ? "email" : property.type === "phone" ? "tel" : "url"}
            disabled={disabled}
            placeholder={placeholder || (property.type === "email" ? "you@example.com" : "")}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case "person":
        return (
          <Select
            className="w-full border border-[var(--border-strong)]"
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
            disabled={disabled}
            placeholder={placeholder}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        );
    }
  })();

  return (
    <div>
      {input}
      {error ? <p className="mt-1 text-[12px] text-[var(--danger)]">{error}</p> : null}
    </div>
  );
}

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
  const [names, setNames] = useState<Record<string, string>>({});
  const ids = (value as string[]) ?? [];
  const maxCount = override?.maxCount ?? 5;
  const maxSize = override?.maxSizeBytes ?? 25 * 1024 * 1024;

  return (
    <div className="flex flex-col gap-2">
      {ids.map((id) => (
        <span key={id} className="flex items-center gap-2 text-[13px]">
          <Paperclip size={13} />
          <span className="truncate">{names[id] ?? "Attached file"}</span>
          {!disabled ? (
            <button
              type="button"
              onClick={() => onChange(ids.filter((i) => i !== id))}
              aria-label="Remove"
            >
              <X size={12} />
            </button>
          ) : null}
        </span>
      ))}
      {ids.length < maxCount && !disabled ? (
        <label className="flex cursor-pointer items-center gap-2 rounded-[4px] border border-dashed border-[var(--border-strong)] px-3 py-3 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
          {uploading ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />}
          {uploading ? "Uploading…" : "Add a file"}
          <input
            type="file"
            className="hidden"
            accept={override?.accept?.join(",")}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > maxSize) {
                alert(`Files must be under ${Math.round(maxSize / 1024 / 1024)} MB`);
                return;
              }
              setUploading(true);
              try {
                const id = await uploadFile(file);
                setNames((prev) => ({ ...prev, [id]: file.name }));
                onChange([...ids, id]);
              } finally {
                setUploading(false);
              }
            }}
          />
        </label>
      ) : null}
    </div>
  );
}
