import type { StorageDriver } from "@/bases/types";
import { d1HttpConfig, d1HttpDriver, d1TokenConfigured } from "./d1-http";
import { sharedDriver } from "./shared";
import type { BaseStore, BaseStoreDriver } from "./types";

export function driverFor(storage: StorageDriver): BaseStoreDriver {
  return storage === "d1" ? d1HttpDriver : sharedDriver;
}

/**
 * The driver new bases get: a dedicated database whenever an API token is set. With a token
 * but no usable account this throws, so a misconfiguration is seen when a base is created
 * instead of every base silently landing in shared storage.
 */
export async function preferredStorage(): Promise<StorageDriver> {
  if (!d1TokenConfigured()) return "shared";
  await d1HttpConfig();
  return "d1";
}

export function openStore(base: {
  id: string;
  storage: StorageDriver;
  databaseId: string | null;
}): BaseStore {
  return driverFor(base.storage).open(base.id, base.databaseId);
}

export type { BaseStore, Statement } from "./types";
export { MAX_PARAMS } from "./types";
