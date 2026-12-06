import { IndexeddbPersistence, storeState } from "y-indexeddb";
import * as Y from "yjs";
import { PAGE_CAP_BYTES, shouldCompact } from "./offline-policy";
import { OfflineRegistry, WIPE_EVENT, docDbName, dropDocDb, idbEntryStore } from "./offline-store";

const LOAD_TIMEOUT_MS = 2000;
const FIRST_MEASURE_DELAY_MS = 2000;
const MEASURE_DELAY_MS = 30_000;
const EXACT_MEASURE_BYTES = PAGE_CAP_BYTES / 2;

let shared: OfflineRegistry | null | undefined;

const registry = (): OfflineRegistry | null => {
  if (shared !== undefined) return shared;
  try {
    shared =
      typeof indexedDB === "undefined" ? null : new OfflineRegistry(idbEntryStore(indexedDB));
  } catch {
    shared = null;
  }
  return shared;
};

export class OfflineDoc {
  hasLocal = false;
  localReadOnly = false;
  /** When the stored copy last matched the server, from an earlier visit (0 if never). */
  syncedAt = 0;
  readonly ready: Promise<boolean>;
  private persistence: IndexeddbPersistence | null = null;
  private registry = registry();
  private serverSynced = false;
  private stopped = false;
  private updates = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;
  private measured: number | null = null;
  private grown = 0;

  constructor(
    private pageId: string,
    private doc: Y.Doc,
    private userId: string,
  ) {
    this.ready = Promise.race([
      this.init(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), LOAD_TIMEOUT_MS)),
    ]);
    if (typeof window !== "undefined") {
      window.addEventListener(WIPE_EVENT, this.onWipeEvent);
      window.addEventListener("pagehide", this.flush);
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  private async init(): Promise<boolean> {
    const reg = this.registry;
    if (!reg || typeof indexedDB === "undefined") return false;
    try {
      for (const id of await reg.adopt(this.userId)) await dropDocDb(indexedDB, id);
      if (this.stopped) return false;
      const persistence = new IndexeddbPersistence(docDbName(this.pageId), this.doc);
      this.persistence = persistence;
      await persistence.whenSynced;
      if (this.stopped) return false;
      const entry = await reg.touch(this.pageId);
      this.hasLocal = !!entry;
      this.localReadOnly = !!entry?.readOnly;
      this.syncedAt = entry?.synced ?? 0;
      this.doc.on("update", this.onUpdate);
      return this.hasLocal;
    } catch {
      return false;
    }
  }

  private onUpdate = (update: Uint8Array) => {
    if (this.stopped) return;
    this.updates++;
    this.grown += update.byteLength;
    if (shouldCompact(this.updates) && this.persistence) {
      this.updates = 0;
      void storeState(this.persistence, true).catch(() => {});
    }
    if (this.serverSynced) this.scheduleMeasure(MEASURE_DELAY_MS);
  };

  private onVisibility = () => {
    if (document.visibilityState === "hidden") this.flush();
  };

  private flush = () => {
    if (this.timer) void this.measure();
  };

  private scheduleMeasure(delay: number) {
    if (this.stopped) return;
    const due = Date.now() + delay;
    if (this.timer && this.due <= due) return;
    if (this.timer) clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.measure();
    }, delay);
  }

  private size(): number {
    if (this.measured === null || this.measured + this.grown > EXACT_MEASURE_BYTES) {
      this.measured = Y.encodeStateAsUpdate(this.doc).byteLength;
      this.grown = 0;
    }
    return this.measured + this.grown;
  }

  private async measure() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const reg = this.registry;
    if (!reg || this.stopped) return;
    try {
      const result = await reg.record(
        this.pageId,
        this.size(),
        this.localReadOnly,
        this.serverSynced ? Date.now() : undefined,
      );
      if (typeof indexedDB !== "undefined")
        for (const id of result.evicted) await dropDocDb(indexedDB, id);
      if (!result.stored) await this.wipe();
    } catch {}
  }

  setReadOnly(readOnly: boolean) {
    if (this.localReadOnly === readOnly) return;
    this.localReadOnly = readOnly;
    if (this.serverSynced) this.scheduleMeasure(FIRST_MEASURE_DELAY_MS);
  }

  markSynced() {
    this.serverSynced = true;
    this.scheduleMeasure(FIRST_MEASURE_DELAY_MS);
  }

  private onWipeEvent = () => {
    void this.wipe();
  };

  async wipe() {
    this.stopped = true;
    this.hasLocal = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      this.doc.off("update", this.onUpdate);
      if (this.persistence) await this.persistence.clearData();
      else if (typeof indexedDB !== "undefined") await dropDocDb(indexedDB, this.pageId);
      await this.registry?.remove(this.pageId);
    } catch {}
  }

  destroy() {
    this.flush();
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (typeof window !== "undefined") {
      window.removeEventListener(WIPE_EVENT, this.onWipeEvent);
      window.removeEventListener("pagehide", this.flush);
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.doc.off("update", this.onUpdate);
    try {
      void this.persistence?.destroy();
    } catch {}
  }
}
