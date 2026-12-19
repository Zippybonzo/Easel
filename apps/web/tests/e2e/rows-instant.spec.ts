import { expect, test } from "@playwright/test";
import { createDatabase } from "./helpers";

// Every create is held this long, so these check what's on screen before the server answers.
const HOLD_MS = 1500;
// Faster than anyone types between rows, slower than one frame (the editor focuses on the next).
const BEAT_MS = 50;

test("a new row is drawn at once and can be named before the server has it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { databaseId } = await createDatabase(page, "Instant table");
  await page.goto(`/${databaseId}`);
  await expect(page.getByRole("grid")).toBeVisible();
  await page.route("**/api/databases/*/rows", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((r) => setTimeout(r, HOLD_MS));
    await route.continue();
  });

  await page.getByRole("grid").getByRole("button", { name: "New", exact: true }).click();
  const field = page.locator("[role=grid] :is(input, textarea):focus");
  await expect(field).toBeVisible({ timeout: HOLD_MS / 2 });
  await page.waitForTimeout(BEAT_MS);
  await page.keyboard.type("First");
  // Enter on the last title adds the next row, as in a list: that one is instant too.
  await page.keyboard.press("Enter");
  await expect(field).toBeVisible({ timeout: HOLD_MS / 2 });
  await page.waitForTimeout(BEAT_MS);
  await page.keyboard.type("Second");
  // Escape would drop an edit, as in a spreadsheet; clicking away keeps it.
  await page.mouse.click(5, 400);

  await page.waitForTimeout(HOLD_MS * 2.5);
  await page.reload();
  await expect(page.getByRole("grid")).toContainText("First");
  await expect(page.getByRole("grid")).toContainText("Second");
  const body = await (await page.request.get(`/api/databases/${databaseId}/rows`)).json();
  expect(body.rows.map((r: { title: string }) => r.title).sort()).toEqual(["First", "Second"]);
  expect(errors).toEqual([]);
});

test("a new card lands in its board column at once", async ({ page }) => {
  const { databaseId } = await createDatabase(page, "Instant board", "board");
  await page.goto(`/${databaseId}`);
  await page.waitForLoadState("networkidle");
  await page.route("**/api/databases/*/rows", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((r) => setTimeout(r, HOLD_MS));
    await route.continue();
  });
  const cards = page.locator("[data-marquee-id]");
  const before = await cards.count();
  await page.getByRole("button", { name: /^New/ }).last().click();
  await expect(cards).toHaveCount(before + 1, { timeout: HOLD_MS / 3 });
  await page.waitForTimeout(HOLD_MS * 1.5);
  await expect(cards).toHaveCount(before + 1);
});
