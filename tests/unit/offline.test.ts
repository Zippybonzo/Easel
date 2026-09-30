import { rowSpan } from "@/database/views/table/virtual";
import {
  COMPACT_AFTER_UPDATES,
  type OfflineEntry,
  PAGE_CAP_BYTES,
  TOTAL_CAP_BYTES,
  exceedsPageCap,
  planEviction,
  shouldCompact,
  totalBytes,
} from "@/editor/collab/offline-policy";
import {
  DOC_DB_PREFIX,
  OfflineRegistry,
  REGISTRY_DB,
  docDbName,
  idbEntryStore,
  wipeAll,
} from "@/editor/collab/offline-store";
import { describe, expect, it } from "vitest";

type Req = {
  result?: any;
  error?: any;
  onsuccess?: () => void;
  onerror?: () => void;
  onupgradeneeded?: () => void;
  onblocked?: () => void;
};

function fakeIndexedDB() {
  const dbs = new Map<string, Map<string, Map<any, any>>>();
  const keyPaths = new Map<string, Map<string, string | undefined>>();

  const later = (fn: () => void) => queueMicrotask(fn);

  const factory = {
    dbs,
    open(name: string) {
      const request: Req = {};
      later(() => {
        const fresh = !dbs.has(name);
        if (fresh) {
          dbs.set(name, new Map());
          keyPaths.set(name, new Map());
        }
        const stores = dbs.get(name)!;
        const paths = keyPaths.get(name)!;
        const db = {
          objectStoreNames: { contains: (n: string) => stores.has(n) },
          createObjectStore(n: string, opts?: { keyPath?: string }) {
            stores.set(n, new Map());
            paths.set(n, opts?.keyPath);
          },
          transaction(store: string) {
            const data = stores.get(store)!;
            const keyPath = paths.get(store);
            const tx: any = { oncomplete: undefined, onerror: undefined, onabort: undefined };
            const done = () => later(() => tx.oncomplete?.());
            const make = (fn: () => any) => {
              const r: Req = {};
              later(() => {
                r.result = fn();
                r.onsuccess?.();
              });
              done();
              return r;
            };
            tx.objectStore = () => ({
              getAll: () => make(() => [...data.values()]),
              get: (k: any) => make(() => data.get(k)),
              put: (v: any, k?: any) =>
                make(() => {
                  const key = keyPath ? v[keyPath] : k;
                  data.set(key, structuredClone(v));
                  return key;
                }),
              delete: (k: any) => make(() => data.delete(k)),
              clear: () => make(() => data.clear()),
            });
            return tx;
          },
        };
        request.result = db;
        if (fresh) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
    deleteDatabase(name: string) {
      const request: Req = {};
      later(() => {
        dbs.delete(name);
        keyPaths.delete(name);
        request.onsuccess?.();
      });
      return request;
    },
    async databases() {
      return [...dbs.keys()].map((name) => ({ name, version: 1 }));
    },
  };
  return factory as unknown as IDBFactory & { dbs: typeof dbs };
}

const entry = (pageId: string, bytes: number, touched: number): OfflineEntry => ({
  pageId,
  bytes,
  touched,
  readOnly: false,
});

describe("offline policy", () => {
  it("sums sizes", () => {
    expect(totalBytes([entry("a", 10, 1), entry("b", 32, 2)])).toBe(42);
    expect(totalBytes([])).toBe(0);
  });

  it("applies the per page cap", () => {
    expect(exceedsPageCap(PAGE_CAP_BYTES)).toBe(false);
    expect(exceedsPageCap(PAGE_CAP_BYTES + 1)).toBe(true);
    expect(exceedsPageCap(11, 10)).toBe(true);
  });

  it("compacts at the threshold", () => {
    expect(shouldCompact(COMPACT_AFTER_UPDATES - 1)).toBe(false);
    expect(shouldCompact(COMPACT_AFTER_UPDATES)).toBe(true);
    expect(shouldCompact(3, 3)).toBe(true);
  });

  it("evicts nothing under the cap", () => {
    expect(planEviction([entry("a", 5, 1), entry("b", 5, 2)], "a", 10)).toEqual([]);
  });

  it("evicts least recently used first until under the cap", () => {
    const entries = [entry("old", 40, 1), entry("mid", 40, 5), entry("new", 40, 9)];
    expect(planEviction(entries, "new", 100)).toEqual(["old"]);
    expect(planEviction(entries, "new", 50)).toEqual(["old", "mid"]);
  });

  it("never evicts the page being kept", () => {
    const entries = [entry("keep", 90, 1), entry("other", 20, 2)];
    expect(planEviction(entries, "keep", 50)).toEqual(["other"]);
    expect(planEviction([entry("keep", 900, 1)], "keep", 50)).toEqual([]);
  });

  it("breaks recency ties by id", () => {
    const entries = [entry("b", 30, 1), entry("a", 30, 1), entry("c", 30, 2)];
    expect(planEviction(entries, "c", 60)).toEqual(["a"]);
  });

  it("uses a 50 MB total default", () => {
    expect(TOTAL_CAP_BYTES).toBe(50 * 1024 * 1024);
  });
});

describe("offline registry over IndexedDB", () => {
  const setup = (limits = {}) => {
    const idb = fakeIndexedDB();
    let clock = 0;
    const registry = new OfflineRegistry(idbEntryStore(idb), limits, () => ++clock);
    return { idb, registry, store: idbEntryStore(idb) };
  };

  it("records and touches entries", async () => {
    const { registry, store } = setup();
    expect(await registry.touch("p1")).toBeUndefined();
    await registry.record("p1", 100, false);
    const touched = await registry.touch("p1");
    expect(touched?.bytes).toBe(100);
    expect((await store.get("p1"))?.touched).toBe(touched?.touched);
  });

  it("evicts least recently used pages when the total cap is exceeded", async () => {
    const { registry, store } = setup({ total: 250 });
    await registry.record("a", 100, false);
    await registry.record("b", 100, false);
    await registry.touch("a");
    const result = await registry.record("c", 100, false);
    expect(result).toEqual({ stored: true, evicted: ["b"] });
    expect((await store.all()).map((e) => e.pageId).sort()).toEqual(["a", "c"]);
  });

  it("rejects and forgets pages over the per page cap", async () => {
    const { registry, store } = setup({ page: 50 });
    await registry.record("a", 40, false);
    expect(await registry.record("a", 60, false)).toEqual({ stored: false, evicted: [] });
    expect(await store.get("a")).toBeUndefined();
  });

  it("keeps the read only flag", async () => {
    const { registry, store } = setup();
    await registry.record("a", 10, true);
    expect((await store.get("a"))?.readOnly).toBe(true);
  });

  it("drops everything when the owner changes", async () => {
    const { registry, store } = setup();
    expect(await registry.adopt("u1")).toEqual([]);
    await registry.record("a", 10, false);
    await registry.record("b", 10, false);
    expect(await registry.adopt("u1")).toEqual([]);
    expect((await registry.adopt("u2")).sort()).toEqual(["a", "b"]);
    expect(await store.all()).toEqual([]);
    expect(await store.getOwner()).toBe("u2");
  });

  it("removes a single page", async () => {
    const { registry, store } = setup();
    await registry.record("a", 10, false);
    await registry.record("b", 10, false);
    await registry.remove("a");
    expect((await store.all()).map((e) => e.pageId)).toEqual(["b"]);
  });

  it("wipes every cached document and the registry", async () => {
    const { idb, registry } = setup();
    await registry.record("a", 10, false);
    idb.dbs.set(docDbName("a"), new Map());
    idb.dbs.set(`${DOC_DB_PREFIX}orphan`, new Map());
    idb.dbs.set("unrelated", new Map());
    await wipeAll(idb);
    expect([...idb.dbs.keys()]).toEqual(["unrelated"]);
    expect(idb.dbs.has(REGISTRY_DB)).toBe(false);
  });

  it("survives a broken IndexedDB", async () => {
    const broken = {
      open() {
        throw new Error("blocked");
      },
      deleteDatabase() {
        throw new Error("blocked");
      },
    } as unknown as IDBFactory;
    await expect(wipeAll(broken)).resolves.toBeUndefined();
    await expect(idbEntryStore(broken).all()).rejects.toThrow();
  });
});

describe("print row window", () => {
  it("passes the virtual window through outside of print", () => {
    const span = { start: 10, end: 40 };
    expect(rowSpan(span, 500, false)).toBe(span);
  });

  it("renders every row while printing", () => {
    expect(rowSpan({ start: 10, end: 40 }, 500, true)).toEqual({ start: 0, end: 500 });
    expect(rowSpan({ start: 0, end: 0 }, 0, true)).toEqual({ start: 0, end: 0 });
  });
});
