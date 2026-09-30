export const MAX_IN_PARAMS = 90;

export function chunked<T>(items: T[], size = MAX_IN_PARAMS): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const placeholders = (items: unknown[]): string => items.map(() => "?").join(",");
