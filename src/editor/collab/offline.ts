import { IndexeddbPersistence, storeState } from "y-indexeddb";
import * as Y from "yjs";
import { shouldCompact } from "./offline-policy";
import { OfflineRegistry, WIPE_EVENT, docDbName, dropDocDb, idbEntryStore } from "./offline-store";

const LOAD_TIMEOUT_MS = 2000;
const MEASURE_DELAY_MS = 2000;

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
  readonly ready: Promise<boolean>;
  private persistence: IndexeddbPersistence | null = null;
  private registry = registry();
  private serverSynced = false;
  private stopped = false;
  private updates = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private pageId: string,
    private doc: Y.Doc,
    private userId: string,
  ) {
    this.ready = Promise.race([
      this.init(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), LOAD_TIMEOUT_MS)),
    ]);
    if (typeof window !== "undefined") window.addEventListener(WIPE_EVENT, this.onWipeEvent);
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
      this.doc.on("update", this.onUpdate);
      return this.hasLocal;
    } catch {
      return false;
    }
  }

  private onUpdate = () => {
    if (this.stopped) return;
    this.updates++;
    if (shouldCompact(this.updates) && this.persistence) {
      this.updates = 0;
      void storeState(this.persistence, true).catch(() => {});
    }
    if (this.serverSynced) this.scheduleMeasure();
  };

  private scheduleMeasure() {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.measure();
    }, MEASURE_DELAY_MS);
  }

  private async measure() {
    const reg = this.registry;
    if (!reg || this.stopped) return;
    try {
      const bytes = Y.encodeStateAsUpdate(this.doc).length;
      const result = await reg.record(this.pageId, bytes, this.localReadOnly);
      if (typeof indexedDB !== "undefined")
        for (const id of result.evicted) await dropDocDb(indexedDB, id);
      if (!result.stored) await this.wipe();
    } catch {}
  }

  setReadOnly(readOnly: boolean) {
    if (this.localReadOnly === readOnly) return;
    this.localReadOnly = readOnly;
    if (this.serverSynced) this.scheduleMeasure();
  }

  markSynced() {
    this.serverSynced = true;
    this.scheduleMeasure();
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
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (typeof window !== "undefined") window.removeEventListener(WIPE_EVENT, this.onWipeEvent);
    this.doc.off("update", this.onUpdate);
    try {
      void this.persistence?.destroy();
    } catch {}
  }
}
