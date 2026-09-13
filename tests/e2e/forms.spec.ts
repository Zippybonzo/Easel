import { expect, test } from "@playwright/test";
import { createDatabase } from "./helpers";

test("creates a form, submits it publicly and sees the row", async ({ page, browser }) => {
  const { databaseId } = await createDatabase(page, "E2E form db");
  const viewResponse = await page.request.post(`/api/databases/${databaseId}/views`, {
    data: { layout: "form", name: "Signup" },
  });
  const { view } = (await viewResponse.json()) as any;

  const schema = await page.request.get(`/api/databases/${databaseId}`);
  const database = (await schema.json()) as any;
  const titleProperty = database.properties.find((p: any) => p.type === "title");

  await page.request.patch(`/api/forms/${view.id}`, {
    data: {
      document: [
        {
          id: "q1",
          type: "question",
          props: { propertyId: titleProperty.id, required: true },
          content: [{ type: "text", text: "What is your name?", styles: {} }],
          children: [],
        },
      ],
      settings: { title: "Signup", requireLogin: false },
    },
  });

  const form = await page.request.get(`/api/forms/${view.id}`);
  const { publicToken } = (await form.json()) as any;

  const anonymous = await browser.newContext();
  const publicPage = await anonymous.newPage();
  await publicPage.goto(`/f/${publicToken}`);
  await expect(publicPage.getByText("What is your name?")).toBeVisible();
  await publicPage.getByPlaceholder("Type your answer…").fill("Anonymous artist");
  await publicPage.getByRole("button", { name: "Submit" }).click();
  await expect(publicPage.getByText("Thanks")).toBeVisible();
  await anonymous.close();

  const rows = await page.request.post(`/api/databases/${databaseId}/query`, {
    data: { limit: 50 },
  });
  const body = (await rows.json()) as any;
  expect(body.rows.some((r: any) => r.title === "Anonymous artist")).toBe(true);
});
