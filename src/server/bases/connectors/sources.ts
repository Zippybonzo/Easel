import { jsonToRows, parseDelimited } from "@/bases/csv";
import { badRequest } from "@/lib/errors";
import { MAX_SOURCE_BYTES } from "../limits";
import { fetchPublic } from "../net";

export type SourceKind = "gsheet" | "csv_url" | "json_url";

/**
 * Turns a Google Sheets link into its CSV export URL. Only docs.google.com is accepted and
 * the URL is rebuilt from the sheet id and tab id, so nothing else in the link is fetched.
 */
export function googleSheetCsvUrl(link: string): string {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw badRequest("Paste a Google Sheets link");
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com")
    throw badRequest("Paste a docs.google.com/spreadsheets link");
  const id = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,120})/.exec(url.pathname)?.[1];
  if (!id) throw badRequest("That link does not point at a spreadsheet");
  const gid = /(?:^|[#&?])gid=(\d{1,12})/.exec(`${url.search}${url.hash}`)?.[1] ?? "0";
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}

/** Downloads and parses a remote source into rows (first row is the header). */
export async function fetchSourceRows(
  kind: SourceKind,
  link: string,
  maxRows = 100_000,
): Promise<string[][]> {
  const target = kind === "gsheet" ? googleSheetCsvUrl(link) : link.trim();
  const res = await fetchPublic(target, {
    maxBytes: MAX_SOURCE_BYTES,
    timeoutMs: 20_000,
    maxRedirects: 5,
    headers: { accept: kind === "json_url" ? "application/json" : "text/csv, text/plain, */*" },
  });
  if (
    res.status === 401 ||
    res.status === 403 ||
    (kind === "gsheet" && res.contentType.includes("text/html"))
  )
    throw badRequest(
      kind === "gsheet"
        ? "Google would not share that sheet. Set it to “Anyone with the link can view” and try again."
        : `The source refused the request (${res.status})`,
    );
  if (res.status >= 400) throw badRequest(`The source answered ${res.status}`);
  if (res.truncated)
    throw badRequest(`The source is larger than ${MAX_SOURCE_BYTES / 1024 / 1024} MB`);
  let rows: string[][];
  if (kind === "json_url") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      throw badRequest("The source did not return JSON");
    }
    rows = jsonToRows(parsed);
  } else rows = parseDelimited(res.text);
  if (!rows.length) throw badRequest("The source is empty");
  return rows.slice(0, maxRows + 1);
}
