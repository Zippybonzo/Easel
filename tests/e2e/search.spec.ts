import { expect, test } from "@playwright/test";
import { createPage } from "./helpers";

test("finds a page by title", async ({ page }) => {
  const title = `Searchable ${Date.now()}`;
  await createPage(page, title);
  await page.waitForTimeout(3000);

  const response = await page.request.get(`/api/search?q=${encodeURIComponent("Searchable")}`);
  const body = (await response.json()) as { hits: { title: string }[] };
  expect(body.hits.some((h) => h.title === title)).toBe(true);
});

test("quick find opens with the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Meta+k");
  await expect(page.getByPlaceholder("Search pages, or type a command…")).toBeVisible();
  await page.keyboard.press("Escape");
});
