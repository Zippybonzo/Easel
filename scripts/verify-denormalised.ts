import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const CHECKS: { name: string; sql: string }[] = [
  {
    name: "pages.database_id matches the parent database",
    sql: `SELECT p.id, p.database_id, p.parent_id FROM pages p
          WHERE p.parent_type = 'database' AND (p.database_id IS NULL OR p.database_id <> p.parent_id)`,
  },
  {
    name: "pages.teamspace_id matches the nearest teamspace ancestor",
    sql: `SELECT c.id, c.teamspace_id AS child_teamspace, p.teamspace_id AS parent_teamspace
          FROM pages c JOIN pages p ON p.id = c.parent_id
          WHERE c.parent_type IN ('page','database') AND c.teamspace_id IS NOT p.teamspace_id`,
  },
  {
    name: "property_values reference live properties",
    sql: `SELECT pv.page_id, pv.property_id FROM property_values pv
          LEFT JOIN properties pr ON pr.id = pv.property_id WHERE pr.id IS NULL`,
  },
  {
    name: "relations have matching property_values",
    sql: `SELECT r.from_page_id, r.from_property_id FROM relations r
          LEFT JOIN property_values pv ON pv.page_id = r.from_page_id AND pv.property_id = r.from_property_id
          WHERE pv.page_id IS NULL`,
  },
  {
    name: "every database has a title property",
    sql: `SELECT d.page_id FROM databases d
          LEFT JOIN properties p ON p.id = d.title_property_id WHERE p.id IS NULL`,
  },
  {
    name: "search index covers live pages",
    sql: `SELECT p.id FROM pages p LEFT JOIN search_rowmap m ON m.page_id = p.id
          WHERE p.archived = 0 AND m.page_id IS NULL LIMIT 50`,
  },
  {
    name: "search_fts rows carry their page's workspace token",
    sql: `SELECT m.rowid, m.page_id, f.ws FROM search_rowmap m
          JOIN search_fts f ON f.rowid = m.rowid
          WHERE f.ws <> 'w' || lower(m.workspace_id) LIMIT 50`,
  },
  {
    name: "search_rowmap workspace matches the page's workspace",
    sql: `SELECT m.rowid, m.page_id FROM search_rowmap m
          JOIN pages p ON p.id = m.page_id
          WHERE m.workspace_id IS NOT p.workspace_id LIMIT 50`,
  },
  {
    name: "search_fts has no rows without a search_rowmap entry",
    sql: `SELECT rowid FROM search_fts WHERE rowid NOT IN (SELECT rowid FROM search_rowmap) LIMIT 50`,
  },
  {
    name: "pages share the workspace of their parent page",
    sql: `SELECT c.id, c.workspace_id AS child_workspace, p.workspace_id AS parent_workspace
          FROM pages c JOIN pages p ON p.id = c.parent_id
          WHERE c.parent_type IN ('page','database') AND c.workspace_id IS NOT p.workspace_id LIMIT 50`,
  },
  {
    name: "pages share the workspace of their teamspace",
    sql: `SELECT c.id, c.workspace_id AS page_workspace, t.workspace_id AS teamspace_workspace
          FROM pages c JOIN teamspaces t ON t.id = c.teamspace_id
          WHERE c.workspace_id IS NOT t.workspace_id LIMIT 50`,
  },
  {
    name: "file references stay inside their file's workspace",
    sql: `SELECT r.file_id, r.page_id FROM file_refs r
          JOIN files f ON f.id = r.file_id JOIN pages p ON p.id = r.page_id
          WHERE f.workspace_id IS NOT p.workspace_id LIMIT 50`,
  },
  {
    name: "notifications point at pages of their own workspace",
    sql: `SELECT n.id, n.page_id FROM notifications n JOIN pages p ON p.id = n.page_id
          WHERE n.workspace_id IS NOT p.workspace_id LIMIT 50`,
  },
  {
    name: "job_failures with a known target carry a workspace",
    sql: `SELECT id, type FROM job_failures
          WHERE workspace_id IS NULL AND (
            json_extract(payload_json, '$.workspaceId') IS NOT NULL
            OR json_extract(payload_json, '$.pageId') IS NOT NULL
            OR json_extract(payload_json, '$.databaseId') IS NOT NULL
            OR json_extract(payload_json, '$.fileId') IS NOT NULL
            OR json_extract(payload_json, '$.importJobId') IS NOT NULL
            OR json_extract(payload_json, '$.formViewId') IS NOT NULL
          ) LIMIT 50`,
  },
  ...[
    "teamspaces",
    "pages",
    "files",
    "activity",
    "notifications",
    "api_tokens",
    "import_jobs",
    "published_pages",
    "search_rowmap",
  ].map((table) => ({
    name: `${table} rows all have a workspace_id`,
    sql: `SELECT rowid FROM ${table} WHERE workspace_id IS NULL LIMIT 50`,
  })),
];

function main() {
  const remote = process.argv.includes("--remote");
  let drift = 0;
  for (const check of CHECKS) {
    const output = execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        "easel",
        remote ? "--remote" : "--local",
        "--json",
        `--command=${check.sql}`,
      ],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(output.slice(output.indexOf("[")));
    const rows = parsed[0]?.results ?? [];
    if (rows.length) {
      drift += rows.length;
      console.error(`✗ ${check.name}: ${rows.length} rows drifted`);
      console.error(JSON.stringify(rows.slice(0, 5), null, 2));
    } else {
      console.log(`✓ ${check.name}`);
    }
  }

  if (drift) {
    console.error(`\n${drift} rows need attention.`);
    process.exit(1);
  }
  console.log("\nNo drift found.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
