import { type OfflineEntry, exceedsPageCap, planEviction } from "./offline-policy";

export const DOC_DB_PREFIX = "easel-doc:";
export const REGISTRY_DB = "easel-offline";
export const WIPE_EVENT = "easel:offline-wipe";

const ENTRIES = "entries";
const META = "meta";
const OWNER_KEY = "owner";

export interface EntryStore {
  all(): Promise<OfflineEntry[]>;
  get(pageId: string): Promise<OfflineEntry | undefined>;
  put(entry: OfflineEntry): Promise<void>;
  remove(pageIds: string[]): Promise<void>;
  clear(): Promise<void>;
  getOwner(): Promise<string | undefined>;
  setOwner(owner: string): Promise<void>;
}

type Factory = Pick<IDBFactory, "open" | "deleteDatabase"> & {
  databases?: IDBFactory["databases"];
};

export const docDbName = (pageId: string) => `${DOC_DB_PREFIX}${pageId}`;

export function idbEntryStore(factory: Factory, name = REGISTRY_DB): EntryStore {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (opened) return opened;
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ENTRIES))
          db.createObjectStore(ENTRIES, { keyPath: "pageId" });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    opened = pending;
    pending.catch(() => {
      if (opened === pending) opened = null;
    });
    return pending;
  };

  const run = async <T>(
    store: string,
    mode: IDBTransactionMode,
    fn: (s: IDBObjectStore) => IDBRequest | IDBRequest[],
  ): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const requests = fn(tx.objectStore(store));
      const last = Array.isArray(requests) ? requests[requests.length - 1] : requests;
      tx.oncomplete = () => resolve(last?.result as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  return {
    all: () => run<OfflineEntry[]>(ENTRIES, "readonly", (s) => s.getAll()),
    get: (pageId) => run<OfflineEntry | undefined>(ENTRIES, "readonly", (s) => s.get(pageId)),
    put: async (entry) => {
      await run(ENTRIES, "readwrite", (s) => s.put(entry));
    },
    remove: async (pageIds) => {
      if (!pageIds.length) return;
      await run(ENTRIES, "readwrite", (s) => pageIds.map((id) => s.delete(id)));
    },
    clear: async () => {
      await run(ENTRIES, "readwrite", (s) => s.clear());
      await run(META, "readwrite", (s) => s.clear());
    },
    getOwner: () => run<string | undefined>(META, "readonly", (s) => s.get(OWNER_KEY)),
    setOwner: async (owner) => {
      await run(META, "readwrite", (s) => s.put(owner, OWNER_KEY));
    },
  };
}

export type RecordResult = { stored: boolean; evicted: string[] };

export class OfflineRegistry {
  constructor(
    private store: EntryStore,
    private limits: { total?: number; page?: number } = {},
    private now: () => number = Date.now,
  ) {}

  async adopt(owner: string): Promise<string[]> {
    const current = await this.store.getOwner();
    if (current === owner) return [];
    const stale = (await this.store.all()).map((entry) => entry.pageId);
    await this.store.clear();
    await this.store.setOwner(owner);
    return stale;
  }

  async touch(pageId: string): Promise<OfflineEntry | undefined> {
    const entry = await this.store.get(pageId);
    if (!entry) return undefined;
    const next = { ...entry, touched: this.now() };
    await this.store.put(next);
    return next;
  }

  async record(
    pageId: string,
    bytes: number,
    readOnly: boolean,
    synced?: number,
  ): Promise<RecordResult> {
    if (exceedsPageCap(bytes, this.limits.page)) {
      await this.store.remove([pageId]);
      return { stored: false, evicted: [] };
    }
    const lastSynced = synced ?? (await this.store.get(pageId))?.synced;
    await this.store.put({
      pageId,
      bytes,
      readOnly,
      touched: this.now(),
      ...(lastSynced ? { synced: lastSynced } : {}),
    });
    const evicted = planEviction(await this.store.all(), pageId, this.limits.total);
    await this.store.remove(evicted);
    return { stored: true, evicted };
  }

  remove(pageId: string) {
    return this.store.remove([pageId]);
  }
}

const dropDb = (factory: Factory, name: string) =>
  new Promise<void>((resolve) => {
    try {
      const request = factory.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });

export const dropDocDb = (factory: Factory, pageId: string) => dropDb(factory, docDbName(pageId));

export async function wipeAll(factory: Factory) {
  const names = new Set<string>();
  try {
    for (const entry of await idbEntryStore(factory).all()) names.add(docDbName(entry.pageId));
  } catch {}
  try {
    for (const info of (await factory.databases?.()) ?? [])
      if (info.name?.startsWith(DOC_DB_PREFIX)) names.add(info.name);
  } catch {}
  await Promise.all([...names].map((name) => dropDb(factory, name)));
  await dropDb(factory, REGISTRY_DB);
}

export async function clearOfflineDocs(): Promise<void> {
  try {
    if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
    window.dispatchEvent(new Event(WIPE_EVENT));
    await wipeAll(indexedDB);
  } catch {}
}
