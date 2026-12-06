"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type ReactNode, useEffect, useMemo } from "react";
import { type NavIntent, announceNavigation, shareCover } from "./nav-intent";
import { PageContextMenu } from "./page-actions";
import { warmPageBody } from "./warm";

/**
 * Prefetch a route when the pointer or focus reaches its link, not when the link scrolls
 * into view. Next's default viewport prefetch is one Worker request per visible link per
 * page load, which for lists (inbox, search, breadcrumbs, sidebar) adds up quickly.
 * Spread the result onto a `<Link prefetch={false}>`.
 */
export function useIntentPrefetch(
  href: string | null | undefined,
  kind?: "page" | "database" | "base" | null,
) {
  const router = useRouter();
  return useMemo(() => {
    let done = false;
    const prefetch = () => {
      if (done || !href) return;
      done = true;
      router.prefetch(href);
      warmPageBody(kind);
    };
    // Touch has no hover: the finger-down moment is the earliest sign of a tap.
    return { onPointerEnter: prefetch, onFocus: prefetch, onTouchStart: prefetch };
  }, [router, href, kind]);
}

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
  const href = `/${intent.id}`;
  const prefetch = useIntentPrefetch(href, intent.kind);
  // A link that knows the page's cover tells the others (a sidebar row doesn't know it).
  useEffect(() => shareCover(intent.id, intent.cover), [intent.id, intent.cover]);
  return (
    <PageContextMenu
      page={{ id: intent.id, title: intent.title, icon: intent.icon, kind: intent.kind }}
    >
      <Link
        href={href}
        prefetch={false}
        {...prefetch}
        className={className}
        style={style}
        onNavigate={() => announceNavigation(intent)}
      >
        {children}
      </Link>
    </PageContextMenu>
  );
}
