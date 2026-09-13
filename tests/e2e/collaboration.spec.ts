import { expect, test } from "@playwright/test";
import { createPage } from "./helpers";

test("two browsers editing one page converge", async ({ page, browser }) => {
  const pageId = await createPage(page, "Collaborative");
  await page.goto(`/${pageId}`);
  const editorA = page.locator(".easel-editor [contenteditable='true']").first();
  await editorA.click();
  await editorA.type("From the first browser. ");

  const second = await browser.newContext({
    extraHTTPHeaders: { "x-easel-test-user": process.env.E2E_USER_ID ?? "" },
  });
  const pageB = await second.newPage();
  await pageB.goto(`/${pageId}`);
  const editorB = pageB.locator(".easel-editor [contenteditable='true']").first();
  await expect(editorB).toContainText("From the first browser.", { timeout: 15_000 });

  await editorB.click();
  await editorB.type("And the second.");
  await expect(editorA).toContainText("And the second.", { timeout: 15_000 });

  await second.close();
});

test("a viewer cannot write", async ({ page, browser }) => {
  const pageId = await createPage(page, "Read only");
  const viewerId = process.env.E2E_VIEWER_ID;
  test.skip(!viewerId, "E2E_VIEWER_ID is not set");

  await page.request.put(`/api/pages/${pageId}/shares`, {
    data: { subjectType: "user", subjectId: viewerId, role: "view" },
  });

  const viewerContext = await browser.newContext({
    extraHTTPHeaders: { "x-easel-test-user": viewerId! },
  });
  const viewerPage = await viewerContext.newPage();
  await viewerPage.goto(`/${pageId}`);
  await expect(viewerPage.locator(".easel-editor [contenteditable='true']")).toHaveCount(0);
  await viewerContext.close();
});
