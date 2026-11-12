import { cn } from "@/lib/cn";
import type { MenuInput } from "@/lib/menu-entries";
import type { ReactNode } from "react";
import { EntriesContextMenu } from "../menu-entries";

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // A real border rather than an inset ring: the sticky header's background would paint over a ring.
    <div
      className={cn(
        "easel-scroll max-h-[70vh] overflow-auto rounded-[12px] border border-[var(--border)]",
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
  "easel-hover easel-press inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border-strong)] px-2.5 text-[14px] font-medium text-[var(--text-primary)] outline-none hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]";

/** A link drawn as `<Button variant="subtle">`. */
export const ghostLinkClass =
  "easel-hover easel-press inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] px-2.5 text-[14px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]";

/** A quiet 24px link beside a section heading or in a title's actions ("View all", "All users"). */
export const smallLinkClass =
  "easel-hover inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]";
