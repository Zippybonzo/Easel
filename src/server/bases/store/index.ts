import type { StorageDriver } from "@/bases/types";
import { d1HttpConfig, d1HttpDriver } from "./d1-http";
import { sharedDriver } from "./shared";
import type { BaseStore, BaseStoreDriver } from "./types";

export function driverFor(storage: StorageDriver): BaseStoreDriver {
  return storage === "d1" ? d1HttpDriver : sharedDriver;
}

/** The driver new bases get: a dedicated database when the API is configured. */
export const preferredStorage = (): StorageDriver => (d1HttpConfig() ? "d1" : "shared");

export function openStore(base: {
  id: string;
  storage: StorageDriver;
  databaseId: string | null;
}): BaseStore {
  return driverFor(base.storage).open(base.id, base.databaseId);
}

export type { BaseStore, Statement } from "./types";
export { MAX_PARAMS } from "./types";
