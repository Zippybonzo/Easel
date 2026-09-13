import { expect, test } from "@playwright/test";
import { createPage } from "./helpers";

const cell = (text: string) => ({
  type: "tableCell",
  content: [{ type: "text", text, styles: {} }],
  props: {
    colspan: 1,
    rowspan: 1,
    backgroundColor: "default",
    textColor: "default",
    textAlignment: "left",
  },
});

const tableBlock = {
  type: "table",
  props: { textColor: "default" },
  content: {
    type: "tableContent",
    columnWidths: [null, null, null],
    headerRows: 1,
    rows: [
      { cells: [cell("Offence"), cell("Penalty"), cell("Notes")] },
      { cells: [cell("Speeding"), cell("3 points"), cell("—")] },
      { cells: [cell("Parking"), cell("Fine"), cell("—")] },
    ],
  },
  children: [],
};

test("dump table handle menu DOM", async ({ page }) => {
  const pageId = await createPage(page, "Table DOM");
  const put = await page.request.put(`/api/pages/${pageId}/document`, {
    data: { blocks: [tableBlock, { type: "paragraph", content: [] }] },
  });
  expect(put.ok()).toBeTruthy();

  await page.addInitScript(() => localStorage.setItem("easel-theme", "dark"));
  await page.goto(`/${pageId}`);
  await expect(page.locator("textarea").first()).toBeVisible();
  await page.waitForTimeout(2000);

  const tables = await page.locator('[data-content-type="table"]').count();
  console.log("TABLE COUNT", tables);
  expect(tables).toBeGreaterThan(0);

  await page.screenshot({ path: "/tmp/easel-shots/table-dark.png" });

  const firstCell = page
    .locator('[data-content-type="table"] td, [data-content-type="table"] th')
    .first();
  await firstCell.hover();
  await page.waitForTimeout(700);

  const handleSel = ".bn-table-handle, [class*='table-handle']";
  const handles = await page.locator(handleSel).count();
  console.log("TABLE HANDLES", handles);

  if (handles > 0) {
    await page.locator(handleSel).first().click({ force: true });
    await page.waitForTimeout(900);
  }

  const dump = await page.evaluate(() => {
    const menus = [...document.querySelectorAll('[role="menu"], .bn-menu-dropdown')];
    return menus.map((m) => {
      const el = m as HTMLElement;
      const cs = getComputedStyle(el);
      const item = el.querySelector('[role="menuitem"]') as HTMLElement | null;
      const ics = item ? getComputedStyle(item) : null;
      return {
        cls: el.className,
        text: el.innerText.slice(0, 80),
        font: cs.fontFamily,
        fontSize: cs.fontSize,
        bg: cs.backgroundColor,
        radius: cs.borderRadius,
        borderWidth: cs.borderWidth,
        borderColor: cs.borderColor,
        padding: cs.padding,
        boxShadow: cs.boxShadow.slice(0, 60),
        itemCls: item?.className ?? null,
        itemFont: ics?.fontFamily ?? null,
        itemHeight: ics?.height ?? null,
        itemPadding: ics?.padding ?? null,
      };
    });
  });
  console.log("MENUS", JSON.stringify(dump, null, 2));

  await page.screenshot({ path: "/tmp/easel-shots/table-menu-dark.png" });
});
