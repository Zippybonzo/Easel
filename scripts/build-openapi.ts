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
writeFileSync("docs/openapi.json", JSON.stringify(document, null, 2));
console.log("Wrote docs/openapi.json");
