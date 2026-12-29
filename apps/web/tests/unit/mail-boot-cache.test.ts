import { clearMailCache, readMailCache, writeMailCache } from "@/ui/mail/boot-cache";
import { beforeEach, describe, expect, it } from "vitest";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
const boot = (id: string) => ({ database: { id } }) as never;

describe("mail boot cache", () => {
  beforeEach(() => {
    store.clear();
    (globalThis as { window?: unknown }).window = { localStorage: storage };
  });

  it("keeps one mailbox per user", () => {
    writeMailCache("a", boot("db-a"));
    expect(readMailCache("a")?.database?.id).toBe("db-a");
    expect(readMailCache("b")).toBeNull();
  });

  it("forgets every user's mailbox, and the old unkeyed one, on sign-out", () => {
    writeMailCache("a", boot("db-a"));
    writeMailCache("b", boot("db-b"));
    store.set("easel:mail-bootstrap", "{}");
    store.set("unrelated", "x");
    clearMailCache();
    expect([...store.keys()]).toEqual(["unrelated"]);
  });
});
