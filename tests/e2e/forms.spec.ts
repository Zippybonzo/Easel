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

test("routes a respondent past a section based on an earlier answer", async ({ page, browser }) => {
  const { databaseId } = await createDatabase(page, "E2E branching form db");
  const viewResponse = await page.request.post(`/api/databases/${databaseId}/views`, {
    data: { layout: "form", name: "Application" },
  });
  const { view } = (await viewResponse.json()) as any;

  const modeResponse = await page.request.post(`/api/databases/${databaseId}/properties`, {
    data: { name: "Applying as", type: "select" },
  });
  const modeProperty = ((await modeResponse.json()) as any).property;
  for (const name of ["Solo", "Team"])
    await page.request.post(`/api/properties/${modeProperty.id}/options`, { data: { name } });

  const teamResponse = await page.request.post(`/api/databases/${databaseId}/properties`, {
    data: { name: "Team name", type: "text" },
  });
  const teamProperty = ((await teamResponse.json()) as any).property;

  const schema = await page.request.get(`/api/databases/${databaseId}`);
  const database = (await schema.json()) as any;
  const titleProperty = database.properties.find((p: any) => p.type === "title");
  const mode = database.properties.find((p: any) => p.id === modeProperty.id);
  const soloOption = mode.options.find((o: any) => o.name === "Solo");

  const section = (id: string, title: string, routing?: unknown) => ({
    id,
    type: "section",
    props: { description: "", routing: routing ? JSON.stringify(routing) : "" },
    content: [{ type: "text", text: title, styles: {} }],
    children: [],
  });
  const question = (id: string, propertyId: string, label: string, required = true) => ({
    id,
    type: "question",
    props: { propertyId, required },
    content: [{ type: "text", text: label, styles: {} }],
    children: [],
  });

  await page.request.patch(`/api/forms/${view.id}`, {
    data: {
      document: [
        section("s1", "About you", {
          rules: [{ questionId: "q2", operator: "is", value: soloOption.id, target: "s3" }],
          fallback: "next",
        }),
        question("q1", titleProperty.id, "What is your name?"),
        question("q2", modeProperty.id, "Are you applying solo or as a team?"),
        section("s2", "Your team"),
        question("q3", teamProperty.id, "What is your team called?"),
        section("s3", "Anything else"),
      ],
      settings: { title: "Application", requireLogin: false },
    },
  });

  const form = await page.request.get(`/api/forms/${view.id}`);
  const { publicToken } = (await form.json()) as any;

  const anonymous = await browser.newContext();
  const publicPage = await anonymous.newPage();
  await publicPage.goto(`/f/${publicToken}`);

  await expect(publicPage.getByText("About you")).toBeVisible();
  await expect(publicPage.getByText("Section 1 of 3")).toBeVisible();
  await publicPage.getByPlaceholder("Type your answer…").fill("Solo applicant");
  await publicPage.getByRole("combobox").click();
  await publicPage.getByRole("option", { name: "Solo" }).click();
  await publicPage.getByRole("button", { name: "Next" }).click();

  await expect(publicPage.getByText("Anything else")).toBeVisible();
  await expect(publicPage.getByText("What is your team called?")).toHaveCount(0);

  await publicPage.getByRole("button", { name: "Submit" }).click();
  await expect(publicPage.getByText("Thanks")).toBeVisible();
  await anonymous.close();

  const rows = await page.request.post(`/api/databases/${databaseId}/query`, {
    data: { limit: 50 },
  });
  const body = (await rows.json()) as any;
  const row = body.rows.find((r: any) => r.title === "Solo applicant");
  expect(row).toBeTruthy();
  expect(row.values[teamProperty.id] ?? []).toEqual([]);
});

test("collects a long answer in a box that accepts line breaks", async ({ page, browser }) => {
  const { databaseId } = await createDatabase(page, "E2E long answer db");
  const viewResponse = await page.request.post(`/api/databases/${databaseId}/views`, {
    data: { layout: "form", name: "Feedback" },
  });
  const { view } = (await viewResponse.json()) as any;

  const storyResponse = await page.request.post(`/api/databases/${databaseId}/properties`, {
    data: { name: "Your story", type: "text", config: { multiline: true } },
  });
  const storyProperty = ((await storyResponse.json()) as any).property;

  const schema = await page.request.get(`/api/databases/${databaseId}`);
  const titleProperty = ((await schema.json()) as any).properties.find(
    (p: any) => p.type === "title",
  );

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
        {
          id: "q2",
          type: "question",
          props: {
            propertyId: storyProperty.id,
            required: true,
            inputOverride: JSON.stringify({ multiline: true, rows: 6 }),
          },
          content: [{ type: "text", text: "Tell us your story", styles: {} }],
          children: [],
        },
      ],
      settings: { title: "Feedback", requireLogin: false },
    },
  });

  const form = await page.request.get(`/api/forms/${view.id}`);
  const { publicToken } = (await form.json()) as any;

  const anonymous = await browser.newContext();
  const publicPage = await anonymous.newPage();
  await publicPage.goto(`/f/${publicToken}`);

  await publicPage.locator("input[placeholder='Type your answer…']").fill("Long writer");
  const long = publicPage.locator("textarea[placeholder='Type your answer…']");
  await expect(long).toBeVisible();

  const before = await long.evaluate((el) => el.clientHeight);
  await long.fill("First paragraph.\nSecond paragraph.\nThird paragraph.\nFourth paragraph.");
  expect(await long.inputValue()).toContain("\n");
  expect(await long.evaluate((el) => el.clientHeight)).toBe(before);

  await long.fill(Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}.`).join("\n"));
  expect(await long.evaluate((el) => el.clientHeight)).toBeGreaterThan(before);
  await long.fill("First paragraph.\nSecond paragraph.\nThird paragraph.");

  await publicPage.getByRole("button", { name: "Submit" }).click();
  await expect(publicPage.getByText("Thanks")).toBeVisible();
  await anonymous.close();

  const rows = await page.request.post(`/api/databases/${databaseId}/query`, {
    data: { limit: 50 },
  });
  const row = ((await rows.json()) as any).rows.find((r: any) => r.title === "Long writer");
  expect(row).toBeTruthy();
  expect(row.values[storyProperty.id][0].text).toContain("Second paragraph.");
});
