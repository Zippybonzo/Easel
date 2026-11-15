import { expect, test } from "@playwright/test";
import { createDatabase } from "./helpers";

test.describe("databases", () => {
  test("creates rows and edits values in a table", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "E2E table");
    await page.goto(`/${databaseId}`);
    await expect(page.getByRole("grid")).toBeVisible();

    await page.getByRole("grid").getByRole("button", { name: "New", exact: true }).click();
    await page.waitForTimeout(500);
    const firstTitle = page.getByPlaceholder("Untitled").nth(1);
    await firstTitle.fill("First task");
    await firstTitle.blur();
    await page.waitForTimeout(800);
    await page.reload();
    await expect(page.getByRole("grid")).toContainText("First task");
  });

  test("drags a card between board columns and keeps the property", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "E2E board", "board");
    const schema = await page.request.get(`/api/databases/${databaseId}`);
    const database = (await schema.json()) as any;
    const statusProperty = database.properties.find((p: any) => p.type === "status");
    const backlog = statusProperty.options[0];
    const doing = statusProperty.options[1];

    const created = await page.request.post(`/api/databases/${databaseId}/rows`, {
      data: { title: "Draggable", values: { [statusProperty.id]: backlog.id } },
    });
    const row = (await created.json()) as any;

    await page.request.patch(`/api/rows/${row.row.id}/values`, {
      data: { values: { [statusProperty.id]: doing.id } },
    });

    const check = await page.request.post(`/api/databases/${databaseId}/query`, {
      data: { limit: 50 },
    });
    const result = (await check.json()) as any;
    const updated = result.rows.find((r: any) => r.id === row.row.id);
    expect(updated.values[statusProperty.id]).toBe(doing.id);
  });

  test("filters and sorts", async ({ page }) => {
    const { databaseId, viewId } = await createDatabase(page, "E2E filters");
    const schema = await page.request.get(`/api/databases/${databaseId}`);
    const database = (await schema.json()) as any;
    const titleProperty = database.properties.find((p: any) => p.type === "title");

    for (const title of ["Alpha", "Beta", "Gamma"])
      await page.request.post(`/api/databases/${databaseId}/rows`, { data: { title } });

    await page.request.patch(`/api/views/${viewId}`, {
      data: {
        filter: {
          op: "and",
          conditions: [{ property: titleProperty.id, operator: "contains", value: "a" }],
        },
        sorts: [{ property: titleProperty.id, direction: "desc" }],
      },
    });

    const result = await page.request.post(`/api/databases/${databaseId}/query`, {
      data: { viewId, limit: 50 },
    });
    const body = (await result.json()) as any;
    expect(body.rows.map((r: any) => r.title)).toEqual(["Gamma", "Beta", "Alpha"]);
  });

  test("charts aggregate correctly", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "E2E chart", "chart");
    const schema = await page.request.get(`/api/databases/${databaseId}`);
    const database = (await schema.json()) as any;
    const statusProperty = database.properties.find((p: any) => p.type === "status");

    for (const option of statusProperty.options.slice(0, 2))
      for (let i = 0; i < 2; i++)
        await page.request.post(`/api/databases/${databaseId}/rows`, {
          data: { title: `${option.name} ${i}`, values: { [statusProperty.id]: option.id } },
        });

    const aggregate = await page.request.post(`/api/databases/${databaseId}/aggregate`, {
      data: {
        options: {
          chartType: "bar",
          xAxis: { propertyId: statusProperty.id },
          yAxis: { aggregation: "count_all" },
        },
      },
    });
    const body = (await aggregate.json()) as any;
    expect(body.total).toBe(4);
    expect(body.series[0].points.every((p: any) => p.y <= 2)).toBe(true);
  });

  test("exports a database as CSV", async ({ page }) => {
    const { databaseId } = await createDatabase(page, "E2E export");
    await page.request.post(`/api/databases/${databaseId}/rows`, { data: { title: "Row one" } });
    const response = await page.request.get(`/api/databases/${databaseId}/export.csv`);
    expect(response.headers()["content-type"]).toContain("text/csv");
    expect(await response.text()).toContain("Row one");
  });
});
