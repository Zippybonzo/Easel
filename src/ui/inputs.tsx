"use client";

import { cn } from "@/lib/cn";
import { Check, ChevronDown } from "@/ui/icons";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { type ReactNode, forwardRef } from "react";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-8 w-full rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] [@media(pointer:coarse)]:text-[16px] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "w-full resize-y rounded-[6px] bg-[var(--bg-input)] px-2 py-1.5 text-[14px] [@media(pointer:coarse)]:text-[16px] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export function Checkbox({
  checked,
  onCheckedChange,
  disabled,
  className,
  id,
  tabIndex,
  "aria-label": ariaLabel,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
  /** -1 inside a composite widget (a grid row) that moves focus itself. */
  tabIndex?: number;
  /** Names the box when no visible label is tied to it, such as a row's select box. */
  "aria-label"?: string;
}) {
  return (
    <CheckboxPrimitive.Root
      id={id}
      tabIndex={tabIndex}
      aria-label={ariaLabel}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      className={cn(
        "easel-checkbox flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-[var(--border-strong)] hover:border-[var(--text-tertiary)] data-[state=checked]:border-[var(--accent)] data-[state=checked]:bg-[var(--accent)] disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    >
      {/* Always mounted so the tick transitions on a change but not on first paint. */}
      <CheckboxPrimitive.Indicator forceMount>
        <Check size={12} strokeWidth={3} className="easel-tick text-white" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <SwitchPrimitive.Root
      id={id}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      className="relative h-[14px] w-[26px] shrink-0 rounded-full bg-[var(--text-quaternary)] transition-colors duration-(--dur-fade) ease-(--ease-out) data-[state=checked]:bg-[var(--accent)] disabled:opacity-40"
    >
      <SwitchPrimitive.Thumb className="block h-3 w-3 translate-x-[1px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-transform duration-(--dur-fade) ease-(--ease-out) data-[state=checked]:translate-x-[12px]" />
    </SwitchPrimitive.Root>
  );
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  disabled,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  value: string;
  onValueChange: (v: string) => void;
  options: { value: string; label: ReactNode; icon?: ReactNode }[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={cn(
          "easel-hover flex h-7 min-w-0 items-center gap-1 rounded-[6px] px-2 text-[14px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] data-[placeholder]:text-[var(--text-tertiary)] disabled:pointer-events-none disabled:opacity-40",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          collisionPadding={12}
          className="easel-popper easel-scroll z-50 max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-y-auto rounded-[8px] bg-[var(--bg-primary)] p-1"
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className="easel-hover flex min-h-[30px] cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 text-[14px] outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
              >
                {o.icon}
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="ml-auto">
                  <Check size={14} className="text-[var(--text-secondary)]" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function Slider({
  value,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  className,
}: {
  value: number;
  onValueChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}) {
  return (
    <SliderPrimitive.Root
      value={[value]}
      onValueChange={([v]) => onValueChange(v ?? min)}
      min={min}
      max={max}
      step={step}
      className={cn("relative flex h-4 w-full touch-none items-center select-none", className)}
    >
      <SliderPrimitive.Track className="relative h-[3px] w-full grow rounded-full bg-[var(--bg-active)]">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-[var(--accent)]" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className="block h-3.5 w-3.5 rounded-full bg-white"
        style={{ boxShadow: "var(--shadow-card)" }}
        aria-label="Value"
      />
    </SliderPrimitive.Root>
  );
}

export function RadioGroup({
  value,
  onValueChange,
  options,
  className,
}: {
  value: string;
  onValueChange: (v: string) => void;
  options: { value: string; label: ReactNode; description?: string }[];
  className?: string;
}) {
  return (
    <RadioGroupPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      className={cn("flex flex-col gap-2", className)}
    >
      {options.map((o) => (
        <label key={o.value} className="flex cursor-pointer items-start gap-2">
          <RadioGroupPrimitive.Item
            value={o.value}
            className="easel-checkbox mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] hover:border-[var(--text-tertiary)] data-[state=checked]:border-[var(--accent)]"
          >
            <RadioGroupPrimitive.Indicator
              forceMount
              className="easel-radio-dot h-2 w-2 rounded-full bg-[var(--accent)]"
            />
          </RadioGroupPrimitive.Item>
          <span>
            <span className="text-[14px]">{o.label}</span>
            {o.description ? (
              <span className="block text-[12px] text-[var(--text-secondary)]">
                {o.description}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

export function Field({
  label,
  description,
  children,
  htmlFor,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-2.5">
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-[14px] font-medium">
          {label}
        </label>
        {description ? (
          <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{description}</div>
        ) : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Stack({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="py-2.5">
      <div className="mb-1.5 text-[14px] font-medium">{label}</div>
      {description ? (
        <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">{description}</div>
      ) : null}
      {children}
    </div>
  );
}
