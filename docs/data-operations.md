# Data operations

Data operations update many rows of a database at once, optionally using a second database
the way SQL uses `UPDATE … FROM`. They are reached from a view's settings (**Data operations**)
and from a property's menu (**Fill from another database…**, **Auto-link relation…**,
**Find and replace…**, **Set for every row…**). Nothing ever runs user-written SQL: an
operation is a small typed JSON spec, validated with zod (`zOperationSpec` in
`src/server/data-ops/spec.ts`) and then checked against both databases' current properties
(`checkSpec`).

## The spec

```jsonc
{
  "databaseId": "01J…",                 // the database being updated (the target)
  "filter": { "op": "and", "conditions": [] },   // optional, the view filter model
  "source": {                            // optional; null for a plain bulk edit
    "databaseId": "01J…",
    "filter": null,
    "join": { "kind": "match", "conditions": [
      { "target": { "kind": "property", "propertyId": "…" },
        "source": { "kind": "property", "propertyId": "…" },
        "mode": "ignore_case" }          // equals | ignore_case | trimmed | contains | number | date
    ]},                                  // or { "kind": "relation", "propertyId": "…" }
    "multiple": "first",                 // first | skip | combine
    "createMissing": false               // create a source row for each unmatched key
  },
  "assignments": [
    { "propertyId": "…", "write": "overwrite",       // overwrite | fill_empty | append
      "combine": "sum",                              // when multiple = combine
      "value": { "kind": "source", "propertyId": "…" } }
  ]
}
```

A join key is a property or a formula (`{ "kind": "formula", "expression": "lower(prop(\"Name\"))" }`)
evaluated against that side's row. Up to three conditions are ANDed. Multi-valued properties
(multi-select, person, relation) match when any of their names match. Empty keys never match.
`contains` means the target's key contains the source's key, ignoring case.

Assignment values: `source` (a property of the matched row, converted to the target's type),
`target` (another property of the same row), `constant`, `formula` (the existing formula
engine; the matched row's properties are available as `prop("Match.<name>")`), `link` (a
relation to the matched rows; the target must be a relation to the source database), `replace`
(find and replace in a text property, keeping formatting where the match sits inside one run)
and `clear`. `append` adds to a relation, multi-select or person property instead of replacing
it. With `multiple: "combine"`, each assignment combines its values across every match:
`first`, `all` (union of links, options or people), `concat`, `sum`, `count`, `min`, `max`.

Values cross databases by meaning, not by id: select and status options map by name and
unknown names become new options, numbers and dates are parsed from text, rich text is kept
when copying text to text. A value that cannot be converted is left alone and reported as a
warning in the preview.

## Engine and execution

`src/server/data-ops/engine.ts` is pure: given both databases' properties and rows it builds a
plan (per target row: status, matches, the cells that would change, their previous values, and
the source rows to create). Exact match modes use a hash index; `contains` scans. The same
plan drives the preview and every write, so what the preview shows is what runs.

`src/server/data-ops/execute.ts` loads rows through `queryRows` (up to 10,000 per side; the
preview warns when a database is larger) and writes through `bulkWriteRows`, the path bulk
edits use, so validation, new select options, relation back-links (two-way relations stay in
step), formula and rollup recomputation, property history, search indexing and the
`properties_cache_json` mirror all behave exactly as for a normal edit. Relation targets are
checked with `requireLinkedValues` like any other write.

A run is recorded in `data_operation_runs`. Each step re-plans and writes at most 400 cells, in
id order after the run's cursor, so a large database never holds a Worker request open for
long; the dialog calls `step` until the run is done and shows progress. Closing the dialog
mid-run hands the rest to the queue (`data_operation` job), which keeps stepping as the person
who started it. Rows created by `createMissing` are made first, in batches of 200, and then
matched like any other row.

Every changed cell is kept in `data_operation_cells` with its value before and after.
Undo (`revert`) puts back each cell whose current value still equals what the run wrote,
skips the ones someone has edited since, and moves rows the run created to the trash.

## Permissions

Running or previewing needs edit access to the target and view access to the source (edit
access when it creates rows there). Both must be in the same workspace. Every step re-checks
the actor's access. Saved operations belong to one database and workspace and are listed with
view access; saving, deleting and running need edit access. Runs can only be stepped by the
person who started them; anyone with edit access can undo one.

## Saved and automatic operations

`data_operations` stores named specs. An automation can run one with the `run_operation`
action (`{ "type": "run_operation", "operationId": "…" }`), restricted to the page that
triggered it and run with the automation creator's access; the operation must be saved on the
automation's database. Saving with **Run automatically** creates such an automation, triggered
when a page is added or when a property the operation matches on changes. This is how
"automatically link each new task to its project" works. Automatic runs keep no undo record.

## Query view

The dialog can show the operation as read-only, SQL-flavoured text
(`src/server/data-ops/query-text.ts`), for example:

```
UPDATE Tasks
SET Project = LINK(Projects)
FROM Projects
WHERE lower(Tasks."Project name") = lower(Projects.Name)
ON MANY MATCHES TAKE FIRST
INSERT MISSING INTO Projects
```
