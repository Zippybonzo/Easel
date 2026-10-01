"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { type NavIntent, announceNavigation } from "./nav-intent";

export function PageLink({
  intent,
  className,
  style,
  children,
}: {
  intent: NavIntent;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <Link
      href={`/${intent.id}`}
      className={className}
      style={style}
      onNavigate={() => announceNavigation(intent)}
    >
      {children}
    </Link>
  );
}
