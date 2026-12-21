"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";
import { type NavIntent, announceNavigation, shareCover } from "./nav-intent";
import { PageContextMenu } from "./page-actions";
import { inDesktopSidebar, warmPageBody } from "./warm";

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
  // Reaching the link upgrades its Link to a full prefetch (the page's data, not only the
  // loading shell), so the click finds it ready. Spread after `prefetch={false}`.
  const [hot, setHot] = useState(false);
  return useMemo(() => {
    let done = false;
    const prefetch = () => {
      if (done || !href) return;
      router.prefetch(href);
      // Desktop's sidebar passes the address on to the tab, which keeps it for half a minute:
      // every hover is worth passing on, and its own Link must not fetch the page here too.
      if (inDesktopSidebar()) return;
      done = true;
      warmPageBody(kind);
      setHot(true);
    };
    // Touch has no hover: the finger-down moment is the earliest sign of a tap.
    return {
      onPointerEnter: prefetch,
      onFocus: prefetch,
      onTouchStart: prefetch,
      ...(hot ? { prefetch: true as const } : {}),
    };
  }, [router, href, kind, hot]);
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
