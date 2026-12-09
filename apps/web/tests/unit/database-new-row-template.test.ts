import { BLANK_CHOICE, templateForNewRow } from "@/database/ui/toolbar";
import { describe, expect, it } from "vitest";

const ids = ["tpl-meeting", "tpl-bug"];

describe("template a plain New click uses", () => {
  it("explicit default wins over a remembered template", () => {
    expect(
      templateForNewRow({
        defaultTemplateId: "tpl-bug",
        remembered: "tpl-meeting",
        templateIds: ids,
      }),
    ).toBe("tpl-bug");
  });

  it("uses the remembered template when it is still in the list", () => {
    expect(
      templateForNewRow({ defaultTemplateId: null, remembered: "tpl-meeting", templateIds: ids }),
    ).toBe("tpl-meeting");
  });

  it("ignores a remembered template that was deleted", () => {
    expect(
      templateForNewRow({ defaultTemplateId: null, remembered: "tpl-gone", templateIds: ids }),
    ).toBeUndefined();
  });

  it("treats a remembered blank choice as no template", () => {
    expect(BLANK_CHOICE).toBe("blank");
    expect(
      templateForNewRow({ defaultTemplateId: null, remembered: BLANK_CHOICE, templateIds: ids }),
    ).toBeUndefined();
  });

  it("is blank when nothing is stored", () => {
    expect(
      templateForNewRow({ defaultTemplateId: null, remembered: null, templateIds: ids }),
    ).toBeUndefined();
  });
});
