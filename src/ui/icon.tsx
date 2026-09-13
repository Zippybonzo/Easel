"use client";

import { cn } from "@/lib/cn";
import * as Lucide from "lucide-react";
import type { LucideProps } from "lucide-react";

export type IconName = keyof typeof Lucide;

export function Icon({
  name,
  size = 16,
  className,
  ...props
}: { name: string; size?: number } & Omit<LucideProps, "size" | "ref">) {
  const Component = (Lucide as any)[name] ?? Lucide.Square;
  return (
    <Component size={size} strokeWidth={1.75} className={cn("shrink-0", className)} {...props} />
  );
}

export const lucideNames = Object.keys(Lucide).filter(
  (k) => /^[A-Z]/.test(k) && !k.endsWith("Icon") && k !== "createLucideIcon" && k !== "Icon",
);
