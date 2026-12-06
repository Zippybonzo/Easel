import { AppError } from "@/lib/errors";

export const payloadTooLarge = (message = "That request is too large") =>
  new AppError("payload_too_large", message);

/** Largest file the URL and Google Sheets connectors will download. */
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
/** Rows a scheduled sync will bring in per run. */
export const MAX_SYNC_ROWS = 20_000;
