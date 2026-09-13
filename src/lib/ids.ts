import { ulid } from "ulid";

export const newId = (): string => ulid();
export const newIdAt = (ms: number): string => ulid(ms);
export const timeFromId = (id: string): number => {
  const chars = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let t = 0;
  for (let i = 0; i < 10; i++) t = t * 32 + chars.indexOf(id[i]!);
  return t;
};

export const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(v);

export const shortToken = (bytes = 16): string => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
};

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "untitled";
