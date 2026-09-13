import { expect, test } from "@playwright/test";
import { createPage, gotoPage } from "./helpers";

test.describe("pages", () => {
  test("creates a page, types content and keeps it after reload", async ({ page }) => {
    const pageId = await createPage(page, "E2E page");
    await gotoPage(page, pageId);

    await expect(page.locator("textarea").first()).toHaveValue("E2E page");

    const editor = page.locator(".easel-editor [contenteditable='true']").first();
    await editor.click();
    await editor.type("Hello from Playwright");
    await expect(editor).toContainText("Hello from Playwright");

    await page.waitForTimeout(3000);
    await page.reload();
    await expect(page.locator(".easel-editor")).toContainText("Hello from Playwright");
  });

  test("inserts a block from the slash menu", async ({ page }) => {
    const pageId = await createPage(page, "Slash menu");
    await gotoPage(page, pageId);

    const editor = page.locator(".easel-editor [contenteditable='true']").first();
    await editor.click();
    await editor.type("/heading");
    await expect(page.getByText("Heading 1").first()).toBeVisible();
    await page.keyboard.press("Enter");
    await editor.type("A heading");
    await expect(page.locator(".easel-editor h1, .easel-editor [data-level='1']")).toContainText(
      "A heading",
    );
  });

  test("renames a page and shows it in the sidebar", async ({ page }) => {
    const pageId = await createPage(page, "Before rename");
    await gotoPage(page, pageId);
    const title = page.locator("textarea").first();
    await title.fill("After rename");
    await page.waitForTimeout(1200);
    await expect(page.locator("aside")).toContainText("After rename");
  });

  test("moves a page to trash and restores it", async ({ page }) => {
    const pageId = await createPage(page, "Disposable");
    await page.request.delete(`/api/pages/${pageId}`);
    await page.goto("/trash");
    await expect(page.getByText("Disposable")).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).first().click();
    await expect(page.getByText("Page restored")).toBeVisible();
  });

  test("saves and restores a version", async ({ page }) => {
    const pageId = await createPage(page, "Versioned");
    await page.request.post(`/api/pages/${pageId}/versions`);
    const versions = await page.request.get(`/api/pages/${pageId}/versions`);
    const body = (await versions.json()) as { groups: { versions: { id: string }[] }[] };
    expect(body.groups.length).toBeGreaterThan(0);
    const versionId = body.groups[0]!.versions[0]!.id;
    const restore = await page.request.post(`/api/pages/${pageId}/versions/${versionId}/restore`);
    expect(restore.ok()).toBeTruthy();
  });
});
