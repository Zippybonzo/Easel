import { type Page, expect } from "@playwright/test";

export async function createPage(page: Page, title: string): Promise<string> {
  const response = await page.request.post("/api/pages", {
    data: { parentType: "workspace_private", parentId: null, title },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { id: string };
  return body.id;
}

export async function createDatabase(
  page: Page,
  title: string,
  layout = "table",
): Promise<{ databaseId: string; viewId: string }> {
  const response = await page.request.post("/api/databases", {
    data: { parentType: "workspace_private", parentId: null, title, layout },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

export async function gotoPage(page: Page, pageId: string) {
  await page.goto(`/${pageId}`);
  await expect(page.locator("textarea").first()).toBeVisible();
}
