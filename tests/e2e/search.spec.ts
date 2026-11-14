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

test("typed filters become chips, and Backspace takes the last one off", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Meta+k");
  const input = page.locator("[cmdk-input]");
  await expect(input).toBeVisible();
  await input.pressSequentially("type:database ");
  await expect(input).toHaveValue("");
  await expect(page.getByRole("tab", { name: /^Databases/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await input.press("Backspace");
  await expect(page.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  // Tab steps through the types.
  await input.press("Tab");
  await expect(page.getByRole("tab", { name: /^Pages/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
});

test("filters narrow the API without words", async ({ page }) => {
  const title = `Filtered ${Date.now()}`;
  await createPage(page, title);
  const me = await page.request.get("/api/me");
  const { id } = ((await me.json()) as { user: { id: string } }).user;
  const response = await page.request.get(
    `/api/search?createdBy=${encodeURIComponent(id)}&kind=page&sort=edited`,
  );
  const body = (await response.json()) as { hits: { title: string }[] };
  expect(body.hits.some((h) => h.title === title)).toBe(true);
});
