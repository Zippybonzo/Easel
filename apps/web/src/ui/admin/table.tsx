import { cn } from "@/lib/cn";
import type { MenuInput } from "@/lib/menu-entries";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "@/ui/icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { EntriesContextMenu } from "../menu-entries";

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // A real border rather than an inset ring: the sticky header's background would paint over a ring.
    <div
      className={cn(
        "easel-scroll max-h-[70vh] overflow-auto rounded-[8px] border border-[var(--border)]",
        className,
      )}
    >
      <table className="w-full border-collapse text-left text-[14px] tabular-nums">
        {children}
      </table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 z-[1] h-8 whitespace-nowrap border-b border-[var(--border)] bg-[var(--bg-primary)] px-3 text-[12px] font-medium text-[var(--text-tertiary)]",
        className,
      )}
    >
      {children}
    </th>
  );
}

/**
 * A column header that sorts the list. A link, so the sort lives in the address; `href` is
 * where a click goes (the opposite direction when this column is already the sort).
 */
export function SortTh({
  children,
  href,
  direction,
  className,
}: {
  children: ReactNode;
  href: string;
  /** The direction this column is sorted in now, if it is the sort. */
  direction?: "asc" | "desc";
  className?: string;
}) {
  const Arrow = direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        "sticky top-0 z-[1] h-8 whitespace-nowrap border-b border-[var(--border)] bg-[var(--bg-primary)] px-1 text-[12px] font-medium",
        className,
      )}
    >
      <Link
        href={href}
        className={cn(
          "easel-hover inline-flex h-6 items-center gap-1 rounded-[4px] px-2 outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]",
          direction ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {children}
        {direction ? <Arrow size={12} aria-hidden /> : null}
      </Link>
    </th>
  );
}

/** "51–100 of 230", with links to the pages either side. `href` builds a page's address. */
export function Pager({
  page,
  pageSize,
  total,
  href,
  noun,
  plural = `${noun}s`,
}: {
  page: number;
  pageSize: number;
  total: number;
  href: (page: number) => string;
  noun: string;
  plural?: string;
}) {
  if (total <= 0) return null;
  const pages = Math.ceil(total / pageSize);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const arrow =
    "easel-hover inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[13px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)]";
  const on = "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]";
  const off = "pointer-events-none text-[var(--text-quaternary)]";
  return (
    <nav
      aria-label={`${noun} pages`}
      className="mt-3 flex items-center justify-between gap-3 text-[13px] text-[var(--text-secondary)]"
    >
      <span className="tabular-nums">
        {pages > 1 ? `${from.toLocaleString("en-US")}–${to.toLocaleString("en-US")} of ` : ""}
        {total.toLocaleString("en-US")} {total === 1 ? noun : plural}
      </span>
      {pages > 1 ? (
        <span className="flex items-center gap-1">
          {page > 1 ? (
            <Link href={href(page - 1)} className={cn(arrow, on)}>
              <ChevronLeft size={14} aria-hidden />
              Previous
            </Link>
          ) : (
            <span aria-hidden className={cn(arrow, off)}>
              <ChevronLeft size={14} />
              Previous
            </span>
          )}
          {page < pages ? (
            <Link href={href(page + 1)} className={cn(arrow, on)}>
              Next
              <ChevronRight size={14} aria-hidden />
            </Link>
          ) : (
            <span aria-hidden className={cn(arrow, off)}>
              Next
              <ChevronRight size={14} />
            </span>
          )}
        </span>
      ) : null}
    </nav>
  );
}

export function Tr({
  children,
  className,
  menu,
}: { children: ReactNode; className?: string; menu?: MenuInput[] }) {
  return (
    <EntriesContextMenu entries={menu ?? []}>
      <tr
        className={cn(
          "h-9 border-b border-[var(--border)] transition-colors last:border-b-0 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
          className,
        )}
      >
        {children}
      </tr>
    </EntriesContextMenu>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("h-9 px-3 py-1.5 align-middle", className)}>{children}</td>;
}

export const linkClass =
  "rounded-[4px] text-[var(--text-primary)] underline decoration-[var(--text-quaternary)] underline-offset-2 outline-none transition-colors hover:decoration-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]";

/** A link drawn as `<Button variant="outline">`, for server components that cannot call the button's variants. */
export const outlineLinkClass =
  "easel-hover easel-press inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-strong)] px-2.5 text-[14px] font-medium text-[var(--text-primary)] outline-none hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]";

/** A link drawn as `<Button variant="subtle">`. */
export const ghostLinkClass =
  "easel-hover easel-press inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 text-[14px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]";

/** A quiet 24px link beside a section heading or in a title's actions ("View all", "All users"). */
export const smallLinkClass =
  "easel-hover inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]";
