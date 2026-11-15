import { expect, test } from "@playwright/test";
import { createDatabase, createPage } from "./helpers";

test.describe("visual regression", () => {
  test("editor", async ({ page }) => {
    const pageId = await createPage(page, "Visual editor");
    await page.goto(`/${pageId}`);
    await page.waitForTimeout(1500);
    await expect(page).toHaveScreenshot("editor.png", { fullPage: false, maxDiffPixelRatio: 0.03 });
  });

  test("table view", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "Visual table");
    await page.goto(`/${databaseId}`);
    await page.waitForTimeout(1500);
    await expect(page).toHaveScreenshot("table.png", { maxDiffPixelRatio: 0.03 });
  });

  test("board view", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "Visual board", "board");
    await page.goto(`/${databaseId}`);
    await page.waitForTimeout(1500);
    await expect(page).toHaveScreenshot("board.png", { maxDiffPixelRatio: 0.03 });
  });

  test("quick find", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("ControlOrMeta+k");
    await page.waitForTimeout(600);
    await expect(page).toHaveScreenshot("quick-find.png", { maxDiffPixelRatio: 0.03 });
  });
});
