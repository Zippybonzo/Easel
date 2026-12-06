import type { DatabaseDTO } from "./types";

/**
 * A database page's server render already has the schema in hand, so it hands it to the store
 * here instead of leaving the store to fetch `/api/databases/:id` and only then ask for rows.
 * That removes one round trip from the front of every database open.
 *
 * Each seed is used by the first store that mounts for it. The router cache can replay an old
 * payload on back/forward, and by then the schema may have been edited, so a replayed seed
 * (same object, already spent) is ignored and the store fetches as before.
 */
const seeds = new Map<string, DatabaseDTO>();
const spent = new WeakSet<DatabaseDTO>();
const MAX_SEEDS = 8;

export function seedDatabase(database: DatabaseDTO): void {
  if (seeds.get(database.pageId) === database) return;
  seeds.delete(database.pageId);
  seeds.set(database.pageId, database);
  if (seeds.size > MAX_SEEDS) seeds.delete(seeds.keys().next().value as string);
}

export function peekDatabaseSeed(databaseId: string): DatabaseDTO | null {
  const seed = seeds.get(databaseId);
  return seed && !spent.has(seed) ? seed : null;
}

export function spendDatabaseSeed(database: DatabaseDTO): void {
  spent.add(database);
}
