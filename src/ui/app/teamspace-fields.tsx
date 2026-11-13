"use client";

import { cn } from "@/lib/cn";
import { TEAMSPACE_COLORS, type TeamspaceColor } from "@/lib/teamspace-settings";
import { Check, Globe, Lock, Users } from "@/ui/icons";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { IconPicker, teamspaceIconToValue, teamspaceValueToString } from "../emoji-picker";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Tooltip } from "../tooltip";
import { TeamspaceTile } from "./teamspace-tile";

export type TeamspaceAccess = "open" | "closed" | "private";

export const ACCESS_OPTIONS: {
  value: TeamspaceAccess;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    value: "open",
    label: "Open",
    description: "Anyone in the workspace can see and join",
    icon: <Globe size={16} />,
  },
  {
    value: "closed",
    label: "Closed",
    description: "Anyone can see it, but members must be added",
    icon: <Users size={16} />,
  },
  {
    value: "private",
    label: "Private",
    description: "Only members can see it",
    icon: <Lock size={16} />,
  },
];

export const ROLE_OPTIONS = [
  { value: "owner", label: "Owner" },
  { value: "editor", label: "Can edit" },
  { value: "commenter", label: "Can comment" },
  { value: "viewer", label: "Can view" },
];

export const roleName = (role: string) => ROLE_OPTIONS.find((r) => r.value === role)?.label ?? role;

export function AccessPicker({
  value,
  onChange,
  disabled,
}: {
  value: TeamspaceAccess;
  onChange: (value: TeamspaceAccess) => void;
  disabled?: boolean;
}) {
  return (
    <RadioGroupPrimitive.Root
      value={value}
      onValueChange={(v) => onChange(v as TeamspaceAccess)}
      disabled={disabled}
      aria-label="Access"
      className="flex flex-col gap-1.5"
    >
      {ACCESS_OPTIONS.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className={cn(
            "easel-hover flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left outline-none focus-visible:shadow-[var(--shadow-focus)] disabled:cursor-not-allowed disabled:opacity-60",
            "shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
            "data-[state=checked]:bg-[var(--accent-bg)] data-[state=checked]:shadow-[inset_0_0_0_1px_var(--accent)]",
          )}
        >
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]"
          >
            {option.icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium text-[var(--text-primary)]">
              {option.label}
            </span>
            <span className="block text-[12px] text-[var(--text-secondary)] [text-wrap:pretty]">
              {option.description}
            </span>
          </span>
          {/* The slot is always there so the text does not reflow when the tick moves. */}
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <RadioGroupPrimitive.Indicator className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-fill)] text-white">
              <Check size={14} />
            </RadioGroupPrimitive.Indicator>
          </span>
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

export function ColorSwatches({
  value,
  onChange,
  disabled,
}: {
  value: TeamspaceColor | null;
  onChange: (value: TeamspaceColor | null) => void;
  disabled?: boolean;
}) {
  const swatch = (color: TeamspaceColor | null, label: string) => {
    const selected = value === color;
    return (
      <Tooltip key={label} label={label}>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-pressed={selected}
          onClick={() => onChange(color)}
          className={cn(
            "easel-hover flex h-6 w-6 items-center justify-center rounded-full outline-none focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-50",
            selected
              ? "shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--accent)]"
              : "hover:shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--border-strong)]",
          )}
          style={{
            background: color ? `var(--color-text-${color})` : "var(--bg-active)",
          }}
        >
          {color === null ? (
            <span
              aria-hidden
              className="h-[2px] w-3 rotate-45 rounded-full bg-[var(--text-tertiary)]"
            />
          ) : null}
        </button>
      </Tooltip>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {swatch(null, "No colour")}
      {TEAMSPACE_COLORS.map((c) => swatch(c, c[0]!.toUpperCase() + c.slice(1)))}
    </div>
  );
}

export function TeamspaceIconButton({
  name,
  icon,
  color,
  onChange,
  disabled,
  size = 40,
}: {
  name: string;
  icon: string | null;
  color: TeamspaceColor | null;
  onChange: (icon: string | null) => void;
  disabled?: boolean;
  size?: number;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label="Change icon"
          className="easel-hover flex shrink-0 items-center justify-center rounded-[8px] p-1 outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)] disabled:pointer-events-none data-[state=open]:bg-[var(--bg-hover)]"
        >
          <TeamspaceTile name={name || "?"} icon={icon} color={color} size={size} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="p-0">
        <IconPicker
          value={teamspaceIconToValue(icon)}
          onChange={(next) => onChange(teamspaceValueToString(next))}
          onRemove={icon ? () => onChange(null) : undefined}
        />
      </PopoverContent>
    </Popover>
  );
}
