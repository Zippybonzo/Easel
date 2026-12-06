import { importSummary, isTableFile } from "@/database/ui/import-rows";
import { describe, expect, it } from "vitest";

describe("importing rows from a file", () => {
  it("takes spreadsheet files by name or type", () => {
    expect(isTableFile({ name: "Leads.csv", type: "" })).toBe(true);
    expect(isTableFile({ name: "export.TSV", type: "" })).toBe(true);
    expect(isTableFile({ name: "data", type: "text/csv" })).toBe(true);
    expect(isTableFile({ name: "photo.png", type: "image/png" })).toBe(false);
  });

  it("says what it did", () => {
    const undo = async () => {};
    expect(importSummary({ rows: 1, properties: 0, skipped: 0, leftOut: 0, undo })).toBe(
      "Imported 1 row",
    );
    expect(importSummary({ rows: 12, properties: 3, skipped: 2, leftOut: 0, undo })).toBe(
      "Imported 12 rows · 3 new properties · 2 skipped",
    );
  });
});
