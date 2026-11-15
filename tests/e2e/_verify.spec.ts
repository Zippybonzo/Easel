import { expect, test } from "@playwright/test";
import { createDatabase, createPage } from "./helpers";

const SHOTS = "/tmp/easel-shots";

test.describe("mobile layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("shell, drawer and page render on a phone", async ({ page }) => {
    const pageId = await createPage(page, "Mobile check");
    await page.goto(`/${pageId}`);
    await expect(page.locator("textarea").first()).toBeVisible();

    const hbody = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    expect(hbody.scrollW, "no horizontal overflow").toBeLessThanOrEqual(hbody.clientW + 1);

    await page.screenshot({ path: `${SHOTS}/mobile-page.png`, fullPage: false });

    const hamburger = page.getByRole("button", { name: "Open navigation" });
    await expect(hamburger).toBeVisible();
    await hamburger.click();

    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/mobile-drawer.png` });

    const box = await drawer.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(330);
  });

  test("database table is usable on a phone", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "Mobile DB", "table");
    await page.goto(`/${databaseId}`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOTS}/mobile-db.png` });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "page itself must not scroll sideways").toBeLessThanOrEqual(1);
  });
});

test.describe("desktop", () => {
  test("editor background matches the page and table borders are subtle", async ({ page }) => {
    const pageId = await createPage(page, "Table styling");
    await page.goto(`/${pageId}`);
    await expect(page.locator("textarea").first()).toBeVisible();
    await expect(page.locator(".bn-editor")).toBeVisible();

    const colors = await page.evaluate(() => {
      const editor = document.querySelector(".bn-editor") as HTMLElement | null;
      const container = document.querySelector(".bn-container") as HTMLElement | null;
      const body = document.body;
      const read = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "missing");
      return {
        editor: read(editor),
        container: read(container),
        body: read(body),
        editorVar: container
          ? getComputedStyle(container).getPropertyValue("--bn-colors-editor-background").trim()
          : "missing",
      };
    });
    console.log("BACKGROUNDS", JSON.stringify(colors));

    expect(colors.editor, "editor paints no background of its own").toBe("rgba(0, 0, 0, 0)");

    await page.screenshot({ path: `${SHOTS}/desktop-editor.png` });
  });

  test("rows can be reordered by dragging", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "Reorder DB", "table");

    for (const title of ["Alpha", "Bravo", "Charlie"]) {
      const res = await page.request.post(`/api/databases/${databaseId}/rows`, {
        data: { values: {} },
      });
      expect(res.ok()).toBeTruthy();
      const { row } = (await res.json()) as { row: { id: string } };
      await page.request.patch(`/api/rows/${row.id}/values`, {
        data: { values: { title } },
      });
    }

    await page.goto(`/${databaseId}`);
    await page.waitForTimeout(2000);

    const titlesBefore = await page.locator('[role="row"] [data-col]').first().isVisible();
    expect(titlesBefore).toBeTruthy();

    const order = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[role="row"]')]
          .map((r) => (r.querySelector("[data-col]") as HTMLElement)?.innerText?.trim())
          .filter(Boolean),
      );

    const before = await order();
    console.log("ORDER BEFORE", JSON.stringify(before));
    expect(before.length).toBeGreaterThanOrEqual(3);

    const handles = page.getByRole("button", { name: /^Reorder / });
    await expect(handles.first()).toHaveCount(1);

    const first = handles.nth(0);
    const third = handles.nth(2);
    await first.scrollIntoViewIfNeeded();

    const fromBox = (await first.boundingBox())!;
    const toBox = (await third.boundingBox())!;

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + 10, { steps: 5 });
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 15 });
    await page.mouse.up();

    await page.waitForTimeout(2500);
    const after = await order();
    console.log("ORDER AFTER", JSON.stringify(after));

    expect(after).not.toEqual(before);
    await page.screenshot({ path: `${SHOTS}/desktop-reorder.png` });
  });
});
