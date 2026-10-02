const FILE_URL = /\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})/g;

export const fileIdsInText = (text: string): string[] =>
  [...text.matchAll(FILE_URL)].map((match) => match[1]!);

export function httpUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

export function isEmbeddable(src: string): boolean {
  try {
    const url = new URL(src);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (!host.includes(".") || IP_LITERAL.test(host)) return false;
    return host !== "localhost" && !host.endsWith(".localhost");
  } catch {
    return false;
  }
}
