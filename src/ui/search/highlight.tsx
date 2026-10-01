import { useMemo } from "react";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function matchParts(text: string, query: string): { text: string; match: boolean }[] {
  const terms = [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (!terms.length || !text) return [{ text, match: false }];
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  return text
    .split(pattern)
    .map((part, i) => ({ text: part, match: i % 2 === 1 }))
    .filter((part) => part.text);
}

export function Highlight({
  text,
  query,
  className,
  matchClassName = "font-semibold text-[var(--text-primary)]",
}: {
  text: string;
  query: string;
  className?: string;
  matchClassName?: string;
}) {
  const parts = useMemo(() => matchParts(text, query), [text, query]);
  return (
    <span className={className}>
      {parts.map((part, i) =>
        part.match ? (
          <span key={i} className={matchClassName}>
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </span>
  );
}
