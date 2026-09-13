export function fuzzyScore(query: string, target: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 900 - t.length;
  const idx = t.indexOf(q);
  if (idx >= 0) return 700 - idx - t.length * 0.1;
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      streak++;
      score += 10 + streak * 2 + (i === 0 || t[i - 1] === " " ? 8 : 0);
      qi++;
    } else streak = 0;
  }
  return qi === q.length ? score : -1;
}

export function fuzzyFilter<T>(items: T[], query: string, key: (t: T) => string | string[]): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => {
      const keys = key(item);
      const arr = Array.isArray(keys) ? keys : [keys];
      const score = Math.max(...arr.map((k) => fuzzyScore(query, k)));
      return { item, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.item);
}
