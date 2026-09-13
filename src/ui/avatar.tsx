"use client";

import { cn } from "@/lib/cn";
import { colorForUser } from "@/lib/colors";
import * as AvatarPrimitive from "@radix-ui/react-avatar";

export function Avatar({
  name,
  src,
  size = 22,
  userId,
  className,
  ring,
}: {
  name: string;
  src?: string | null;
  size?: number;
  userId?: string;
  className?: string;
  ring?: boolean;
}) {
  const initials = (name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <AvatarPrimitive.Root
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full",
        ring && "ring-2 ring-[var(--bg-primary)]",
        className,
      )}
      style={{ width: size, height: size }}
      title={name}
    >
      {src ? (
        <AvatarPrimitive.Image src={src} alt={name} className="h-full w-full object-cover" />
      ) : null}
      <AvatarPrimitive.Fallback
        className="flex h-full w-full items-center justify-center font-medium text-white"
        style={{
          background: colorForUser(userId ?? name),
          fontSize: Math.max(9, size * 0.42),
        }}
      >
        {initials}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export function AvatarStack({
  users,
  max = 4,
  size = 22,
}: {
  users: { id: string; name: string; avatarUrl?: string | null }[];
  max?: number;
  size?: number;
}) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <div className="flex items-center -space-x-1.5">
      {shown.map((u) => (
        <Avatar key={u.id} name={u.name} src={u.avatarUrl} userId={u.id} size={size} ring />
      ))}
      {extra > 0 ? (
        <span
          className="flex items-center justify-center rounded-full bg-[var(--bg-active)] text-[10px] font-medium text-[var(--text-secondary)] ring-2 ring-[var(--bg-primary)]"
          style={{ width: size, height: size }}
        >
          +{extra}
        </span>
      ) : null}
    </div>
  );
}
