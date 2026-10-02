import { cn } from "@/lib/cn";
import type { MenuInput } from "@/lib/menu-entries";
import type { ReactNode } from "react";
import { EntriesContextMenu } from "../menu-entries";

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "easel-scroll max-h-[70vh] overflow-auto rounded-[12px] shadow-[inset_0_0_0_1px_var(--border)]",
        className,
      )}
    >
      <table className="w-full border-collapse text-left text-[14px]">{children}</table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 z-[1] h-8 whitespace-nowrap border-b border-[var(--border)] bg-[var(--bg-secondary)] px-3 text-[12px] font-medium text-[var(--text-secondary)]",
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
          "h-8 border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--bg-hover)]",
          className,
        )}
      >
        {children}
      </tr>
    </EntriesContextMenu>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("h-8 px-3 align-middle", className)}>{children}</td>;
}

export const linkClass =
  "text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-[var(--text-secondary)]";

export const outlineLinkClass =
  "easel-hover inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--border-strong)] px-2.5 text-[14px] font-medium hover:bg-[var(--bg-hover)]";

export const ghostLinkClass =
  "easel-hover inline-flex h-8 items-center justify-center rounded-[8px] px-2.5 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]";
