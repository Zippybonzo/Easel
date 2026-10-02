"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { type NavIntent, announceNavigation } from "./nav-intent";
import { PageContextMenu } from "./page-actions";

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
  const router = useRouter();
  const prefetched = useRef(false);
  const href = `/${intent.id}`;
  const prefetch = () => {
    if (prefetched.current) return;
    prefetched.current = true;
    router.prefetch(href);
  };
  return (
    <PageContextMenu
      page={{ id: intent.id, title: intent.title, icon: intent.icon, kind: intent.kind }}
    >
      <Link
        href={href}
        prefetch={false}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        className={className}
        style={style}
        onNavigate={() => announceNavigation(intent)}
      >
        {children}
      </Link>
    </PageContextMenu>
  );
}
