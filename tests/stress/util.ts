export async function time<T>(label: string, fn: () => Promise<T>, runs = 3) {
  const ms: number[] = [];
  let out!: T;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    out = await fn();
    ms.push(performance.now() - t);
  }
  ms.sort((a, b) => a - b);
  console.log(`  ${label.padEnd(52)} ${ms[Math.floor(ms.length / 2)]!.toFixed(1).padStart(9)} ms (median of ${runs})`);
  return out;
}
export const mem = () => `${(process.memoryUsage().rss / 1048576).toFixed(0)} MB rss`;
