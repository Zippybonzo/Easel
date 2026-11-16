import { Search, X } from "@/ui/icons";
import Link from "next/link";

/**
 * A list's search box. A plain GET form, so the search lives in the address and works before
 * any script has loaded; Enter searches, the cross clears it.
 */
export function SearchForm({
  action,
  q,
  hidden = {},
  placeholder,
  label,
}: {
  action: string;
  q?: string;
  hidden?: Record<string, string | undefined>;
  placeholder: string;
  label: string;
}) {
  const kept = Object.entries(hidden).filter((e): e is [string, string] => !!e[1]);
  const clear = kept.length ? `${action}?${new URLSearchParams(kept).toString()}` : action;
  return (
    <form method="get" action={action} role="search" className="relative w-full sm:w-[280px]">
      {kept.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Search
        size={14}
        aria-hidden
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
      />
      <input
        type="search"
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        aria-label={label}
        className="h-8 w-full rounded-[6px] bg-[var(--bg-input)] pl-8 pr-8 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] [@media(pointer:coarse)]:text-[16px] [&::-webkit-search-cancel-button]:hidden"
      />
      {q ? (
        <Link
          href={clear}
          aria-label="Clear search"
          className="easel-hover absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          <X size={14} />
        </Link>
      ) : null}
    </form>
  );
}
