import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app } from "electron";
import { sessionFor } from "./session";
import { type PageHit, type SpotlightItem, spotlightItem } from "./spotlight-items";
import { settings } from "./store";

/**
 * Puts the workspace's pages in macOS Spotlight. Every few hours (and on sign-in) it lists
 * the pages you can open, with the same search the app uses, and hands them to Core Spotlight
 * through a small native addon (native/spotlight); pages you open are added as you go.
 * Choosing one in Spotlight opens it in a tab (index.ts, continue-activity). Nothing leaves
 * the Mac: Spotlight's index is local.
 *
 * Without the addon (Windows, Linux, a dev build that didn't build it) this does nothing.
 */

type Native = {
  index(items: SpotlightItem[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
  removeDomains(domains: string[]): Promise<void>;
  removeAll(): Promise<void>;
  available(): boolean;
};

let native: Native | null | undefined;
function addon(): Native | null {
  if (native !== undefined) return native;
  native = null;
  if (process.platform !== "darwin") return null;
  const candidates = [
    join(process.resourcesPath, "native/spotlight.node"),
    join(app.getAppPath(), "build/native/spotlight.node"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const loaded = createRequire(__filename)(file) as Native;
      native = loaded.available() ? loaded : null;
    } catch (error) {
      console.warn("[spotlight] couldn't load the addon:", (error as Error).message);
    }
    break;
  }
  return native;
}

export const spotlightSupported = (): boolean => addon() !== null;

/** Enough to find a workspace's pages without indexing a whole enterprise's archive. */
const MAX_PAGES = 3000;
const PAGE_SIZE = 100;
const RESYNC_MS = 3 * 60 * 60 * 1000;
const BATCH = 250;

export class SpotlightIndex {
  private readonly file = join(app.getPath("userData"), "spotlight.json");
  private indexed = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private syncing: Promise<void> | null = null;
  private lastSync = 0;
  private where: {
    origin: string;
    host: string;
    partition: string;
    workspaceName: string | null;
  } | null = null;

  constructor() {
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8")) as { ids?: string[] };
      this.indexed = new Set(saved.ids ?? []);
    } catch {}
  }

  private get on(): boolean {
    return settings().get("spotlight") && addon() !== null;
  }

  /** Signed in to a server: index it now and every few hours. */
  start(origin: string, host: string, partition: string): void {
    this.where = { origin, host, partition, workspaceName: this.where?.workspaceName ?? null };
    if (!this.on) return;
    void this.sync();
    if (!this.timer) this.timer = setInterval(() => void this.sync(), RESYNC_MS);
  }

  /** The window came forward: catch up if it's been a while (the Mac may have slept). */
  nudge(): void {
    if (this.where && this.on && Date.now() - this.lastSync > 30 * 60 * 1000) void this.sync();
  }

  workspace(name: string | null): void {
    if (this.where && name) this.where.workspaceName = name;
  }

  /** A page was opened (or renamed) in a tab: Spotlight hears about it straight away. */
  visited(hit: PageHit): void {
    if (!this.where || !this.on) return;
    const item = spotlightItem(hit, this.where);
    if (!item) return;
    this.indexed.add(item.id);
    void addon()
      ?.index([item])
      .catch(() => {});
    this.saveSoon();
  }

  /** Signed out, another server, or switched off: take everything back out. */
  async clear(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.where = null;
    this.indexed.clear();
    this.save();
    await addon()
      ?.removeAll()
      .catch(() => {});
  }

  setEnabled(enabled: boolean): void {
    settings().set("spotlight", enabled);
    if (!enabled) {
      const where = this.where;
      void this.clear().then(() => {
        this.where = where;
      });
    } else if (this.where) this.start(this.where.origin, this.where.host, this.where.partition);
  }

  private sync(): Promise<void> {
    this.syncing ??= this.run().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async run(): Promise<void> {
    const where = this.where;
    const index = addon();
    if (!where || !index) return;
    const items: SpotlightItem[] = [];
    try {
      // Pages, then databases and bases; not database rows, which can run to thousands.
      for (const kind of ["page", "database", "base"]) {
        let offset = 0;
        while (items.length < MAX_PAGES) {
          const url = `${where.origin}/api/search?kind=${kind}&sort=edited&limit=${PAGE_SIZE}&offset=${offset}`;
          const response = await sessionFor(where.partition).fetch(url, {
            headers: { accept: "application/json" },
            credentials: "include",
          });
          if (!response.ok) return;
          const body = (await response.json()) as { hits?: PageHit[]; nextOffset?: number | null };
          for (const hit of body.hits ?? []) {
            const item = spotlightItem(hit, where);
            if (item) items.push(item);
          }
          if (!body.hits?.length || body.nextOffset == null) break;
          offset = body.nextOffset;
        }
      }
    } catch {
      return; // Offline or signed out: try again next time.
    }
    if (this.where !== where) return;

    for (let i = 0; i < items.length; i += BATCH)
      await index.index(items.slice(i, i + BATCH)).catch(() => {});
    const current = new Set(items.map((i) => i.id));
    // Pages deleted, or no longer shared with you, leave Spotlight too.
    const gone = [...this.indexed].filter((id) => !current.has(id));
    if (gone.length) await index.remove(gone).catch(() => {});
    this.indexed = current;
    this.lastSync = Date.now();
    this.save();
  }

  private saveTimer: NodeJS.Timeout | null = null;
  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 2000);
  }

  private save(): void {
    try {
      writeFileSync(this.file, JSON.stringify({ ids: [...this.indexed] }));
    } catch {}
  }
}
