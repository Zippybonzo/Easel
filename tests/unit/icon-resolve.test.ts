import { resolveIconKey } from "@/ui/icon";
import * as Lucide from "lucide-react";
import { describe, expect, it } from "vitest";

const legacyPickerNames = Object.keys(Lucide).filter(
  (k) => /^[A-Z]/.test(k) && !k.endsWith("Icon") && k !== "createLucideIcon" && k !== "Icon",
);

describe("resolveIconKey", () => {
  it("resolves every name the old picker could store", async () => {
    const missing: string[] = [];
    for (const name of legacyPickerNames) if (!(await resolveIconKey(name))) missing.push(name);
    expect(legacyPickerNames.length).toBeGreaterThan(3000);
    expect(missing).toEqual([]);
  });

  it("maps prefixed, suffixed and kebab names to the same icon", async () => {
    const key = await resolveIconKey("FileText");
    expect(key).not.toBeNull();
    for (const name of ["LucideFileText", "FileTextIcon", "file-text"])
      expect(await resolveIconKey(name)).toBe(key);
    expect(await resolveIconKey("Grid3X3")).toBe(await resolveIconKey("LucideGrid3X3"));
  });

  it("returns null for unknown names", async () => {
    expect(await resolveIconKey("DefinitelyNotAnIcon")).toBeNull();
    expect(await resolveIconKey("")).toBeNull();
  });
});
