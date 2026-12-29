import { mkdirSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { createDocument } from "zod-openapi";
import { zFilterGroup, zGroup, zPageCover, zPageIcon, zQueryBody, zSort } from "../src/lib/zod";

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.any().optional(),
  }),
});

const pageSchema = z.object({
  id: z.string(),
  kind: z.enum(["page", "database"]),
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  title: z.string(),
  iconJson: zPageIcon.nullable(),
  coverJson: zPageCover.nullable(),
  archived: z.number(),
});

const rowSchema = z.object({
  id: z.string(),
  title: z.string(),
  values: z.record(z.any()),
  sortIndex: z.number(),
  createdAt: z.string(),
});

const jsonBody = (schema: z.ZodTypeAny) => ({
  content: { "application/json": { schema } },
});

const document = createDocument({
  openapi: "3.1.0",
  info: {
    title: "Easel API",
    version: "1.0.0",
    description:
      "REST API for Easel. Authenticate with the session cookie, or a personal token as `Authorization: Bearer <token>`.",
  },
  servers: [{ url: "/api" }],
  components: {
    securitySchemes: {
      session: { type: "apiKey", in: "cookie", name: "easel_session" },
      bearer: { type: "http", scheme: "bearer" },
    },
  },
  security: [{ session: [] }, { bearer: [] }],
  paths: {
    "/me": {
      get: {
        summary: "The signed-in user and workspace",
        responses: {
          200: jsonBody(
            z.object({ user: z.any().nullable(), workspace: z.any(), unread: z.number() }),
          ),
        },
      },
    },
    "/sidebar": {
      get: {
        summary: "The sidebar tree for the signed-in user",
        responses: { 200: jsonBody(z.any()) },
      },
    },
    "/pages": {
      post: {
        summary: "Create a page",
        requestBody: jsonBody(
          z.object({
            parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
            parentId: z.string().nullable(),
            kind: z.enum(["page", "database"]).optional(),
            title: z.string().optional(),
            icon: zPageIcon.optional(),
            cover: zPageCover.optional(),
          }),
        ),
        responses: {
          201: jsonBody(z.object({ id: z.string(), page: pageSchema })),
          400: jsonBody(errorSchema),
        },
      },
    },
    "/pages/{pageId}": {
      get: {
        summary: "Read a page",
        responses: { 200: jsonBody(z.object({ page: pageSchema, permission: z.string() })) },
      },
      patch: {
        summary: "Update page metadata",
        requestBody: jsonBody(
          z.object({
            title: z.string().optional(),
            icon: zPageIcon.nullable().optional(),
            cover: zPageCover.nullable().optional(),
            fullWidth: z.boolean().optional(),
            smallText: z.boolean().optional(),
            font: z.enum(["default", "serif", "mono"]).optional(),
            locked: z.boolean().optional(),
          }),
        ),
        responses: { 200: jsonBody(z.object({ page: pageSchema })) },
      },
      delete: {
        summary: "Move a page to trash",
        responses: { 200: jsonBody(z.object({ ok: z.boolean() })) },
      },
    },
    "/pages/{pageId}/document": {
      get: {
        summary: "Read the page document",
        responses: {
          200: jsonBody(
            z.object({ blocks: z.array(z.any()), plainText: z.string(), canEdit: z.boolean() }),
          ),
        },
      },
      put: {
        summary: "Replace the page document",
        requestBody: jsonBody(z.object({ blocks: z.array(z.any()) })),
        responses: { 200: jsonBody(z.object({ ok: z.boolean() })) },
      },
    },
    "/databases/{databaseId}/open": {
      get: {
        summary: "Open a database: its schema, one view's rows, and what those rows name",
        requestParams: {
          query: z.object({
            view: z.string().optional(),
            timezone: z.string().optional(),
            from: z.string().optional(),
            to: z.string().optional(),
          }),
        },
        responses: {
          200: jsonBody(
            z.object({
              database: z.any(),
              level: z.string(),
              viewId: z.string().nullable(),
              result: z.any().nullable(),
              chart: z.any().nullable(),
              dateWindow: z.any().nullable(),
              users: z.array(z.any()),
              pages: z.array(z.any()),
              files: z.array(z.any()),
            }),
          ),
        },
      },
    },
    "/databases/{databaseId}/query": {
      post: {
        summary: "Query database rows",
        requestBody: jsonBody(zQueryBody),
        responses: {
          200: jsonBody(
            z.object({
              rows: z.array(rowSchema),
              groups: z.array(z.any()).optional(),
              aggregations: z.record(z.any()).optional(),
              nextCursor: z.string().nullable(),
              total: z.number(),
            }),
          ),
        },
      },
    },
    "/databases/{databaseId}/aggregate": {
      post: {
        summary: "Aggregate rows for a chart",
        requestBody: jsonBody(
          z.object({ filter: zFilterGroup.nullable().optional(), options: z.any() }),
        ),
        responses: {
          200: jsonBody(
            z.object({
              series: z.array(z.any()),
              categories: z.array(z.string()),
              total: z.number(),
            }),
          ),
        },
      },
    },
    "/databases/{databaseId}/rows": {
      post: {
        summary: "Create a row",
        requestBody: jsonBody(
          z.object({ values: z.record(z.any()).optional(), templateId: z.string().optional() }),
        ),
        responses: { 201: jsonBody(z.object({ row: rowSchema })) },
      },
    },
    "/databases/{databaseId}/sources": {
      get: {
        summary: "List a database's data sources",
        responses: { 200: jsonBody(z.object({ sources: z.array(z.any()) })) },
      },
      post: {
        summary: "Add a new data source, or link an existing database as one",
        requestBody: jsonBody(
          z.union([
            z.object({
              mode: z.literal("new"),
              title: z.string().optional(),
              layout: z.string().optional(),
            }),
            z.object({
              mode: z.literal("link"),
              sourceId: z.string(),
              layout: z.string().optional(),
            }),
          ]),
        ),
        responses: { 201: jsonBody(z.object({ sourceId: z.string(), view: z.any() })) },
      },
      patch: {
        summary: "Reorder data sources",
        requestBody: jsonBody(z.object({ order: z.array(z.string()) })),
        responses: { 200: jsonBody(z.object({ ok: z.boolean() })) },
      },
    },
    "/databases/{databaseId}/sources/{sourceId}": {
      patch: {
        summary: "Rename a data source",
        requestBody: jsonBody(z.object({ title: z.string() })),
        responses: { 200: jsonBody(z.object({ ok: z.boolean() })) },
      },
      delete: {
        summary: "Remove a data source; ?delete=1 also trashes one created inside the database",
        responses: { 200: jsonBody(z.object({ archived: z.boolean() })) },
      },
    },
    "/databases/{databaseId}/sub-items": {
      post: {
        summary:
          "Set up the Parent item / Sub-item relation pair on a database, or return the existing one",
        responses: {
          201: jsonBody(z.object({ subItemPropertyId: z.string(), parentPropertyId: z.string() })),
        },
      },
    },
    "/databases/from-template": {
      post: {
        summary: "Create a database from a template, an empty layout, or a linked data source",
        requestBody: jsonBody(
          z.object({
            target: z.union([
              z.object({ pageId: z.string() }),
              z.object({ parentType: z.string(), parentId: z.string().nullable() }),
            ]),
            templateId: z.string().optional(),
            features: z.array(z.string()).optional(),
            layout: z.string().optional(),
            linkSourceId: z.string().optional(),
          }),
        ),
        responses: {
          201: jsonBody(
            z.object({
              pageId: z.string(),
              databaseId: z.string(),
              viewId: z.string().optional(),
            }),
          ),
        },
      },
    },
    "/rows/{pageId}/values": {
      patch: {
        summary: "Update row property values",
        requestBody: jsonBody(z.object({ values: z.record(z.any()) })),
        responses: { 200: jsonBody(z.object({ row: rowSchema.nullable() })) },
      },
    },
    "/views/{viewId}": {
      patch: {
        summary: "Update a view",
        requestBody: jsonBody(
          z.object({
            name: z.string().optional(),
            filter: zFilterGroup.nullable().optional(),
            sorts: z.array(zSort).optional(),
            group: zGroup.nullable().optional(),
            options: z.record(z.any()).optional(),
            sourceId: z.string().optional(),
          }),
        ),
        responses: { 200: jsonBody(z.object({ view: z.any() })) },
      },
    },
    "/search": {
      get: {
        summary: "Search pages",
        responses: {
          200: jsonBody(z.object({ hits: z.array(z.any()), nextOffset: z.number().nullable() })),
        },
      },
    },
    "/files/presign": {
      post: {
        summary: "Presign a direct upload to R2",
        requestBody: jsonBody(
          z.object({
            name: z.string(),
            mime: z.string(),
            size: z.number(),
            sha256: z.string(),
          }),
        ),
        responses: {
          200: jsonBody(
            z.object({ fileId: z.string(), url: z.string().optional(), deduped: z.boolean() }),
          ),
        },
      },
    },
  },
});

mkdirSync("docs", { recursive: true });
writeFileSync("../../docs/openapi.json", JSON.stringify(document, null, 2));
console.log("Wrote ../../docs/openapi.json");
