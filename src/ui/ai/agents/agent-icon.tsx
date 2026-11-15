"use client";

import { cn } from "@/lib/cn";
import { AiMark } from "../mark";

/** An agent's emoji on a soft tile; the AI mark when it has none. */
export function AgentIcon({ icon, size = 36, className }: { icon: string | null | undefined; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-[10px] bg-[var(--bg-hover)] text-[var(--emoji-ink)]", className)}
      style={{ width: size, height: size, fontSize: size * 0.52 }}
    >
      {icon ? <span className="leading-none">{icon}</span> : <AiMark size={Math.round(size * 0.5)} />}
    </span>
  );
}
