import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ulid } from "ulid";

const remote = process.argv.includes("--remote");
const force = process.argv.includes("--force");

function existingWorkspaces(): number {
  try {
    const out = execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        "easel",
        remote ? "--remote" : "--local",
        "--json",
        "--command",
        "SELECT COUNT(*) AS n FROM workspace",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, CI: "1" } },
    );
    return Number(JSON.parse(out)[0]?.results?.[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

if (!force && existingWorkspaces() > 0) {
  console.error(
    "The database already has a workspace. Seeding would replace it and orphan its pages. Pass --force to seed anyway.",
  );
  process.exit(1);
}
const now = new Date().toISOString();
const statements: string[] = [];

const q = (value: unknown): string => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${String(value).replace(/'/g, "''")}'`;
};

const insert = (table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row);
  statements.push(
    `INSERT OR REPLACE INTO ${table} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys
      .map((k) => q(row[k]))
      .join(", ")});`,
  );
};

const json = (value: unknown) => JSON.stringify(value);

const workspaceId = ulid();
const guildId = process.env.WORKSPACE_DISCORD_GUILD_ID?.trim() || null;
insert("workspace", {
  id: workspaceId,
  name: "Easel",
  slug: "easel",
  settings_json: json({
    versionRetention: { fullDays: 30, dailyDays: 90, weeklyDays: 365 },
    storageQuotaBytes: 200 * 1024 ** 3,
    perFileLimitBytes: 5 * 1024 ** 3,
    adminsSeePrivateTeamspaces: true,
    startWeekOn: 1,
    allowAnonymousForms: true,
  }),
  discord_guild_id: guildId,
  status: "active",
  is_default: 1,
  created_at: now,
  updated_at: now,
});
insert("workspace_quotas", {
  workspace_id: workspaceId,
  storage_bytes: 200 * 1024 ** 3,
  per_file_bytes: 5 * 1024 ** 3,
  max_pages: 250000,
  max_members: 1000,
  max_guests: 200,
  guest_invites_per_day: 50,
  exports_per_day: 5,
  api_tokens_per_user: 10,
  created_at: now,
  updated_at: now,
});

const users = [
  { name: "Thomas", username: "zippybonzo", role: "owner", color: "#2383e2" },
  { name: "Ada", username: "ada", role: "admin", color: "#0f9d58" },
  { name: "Kit", username: "kit", role: "member", color: "#d9730d" },
];
const userIds = users.map(() => ulid());
users.forEach((user, i) => {
  insert("users", {
    id: userIds[i],
    discord_id: `10000000000000000${i}`,
    username: user.username,
    global_name: user.name,
    avatar_url: null,
    email: `${user.username}@example.com`,
    role: user.role,
    discord_roles_json: json([]),
    color: user.color,
    last_seen_at: now,
    disabled: 0,
    created_at: now,
    updated_at: now,
  });
  insert("workspace_members", {
    workspace_id: workspaceId,
    user_id: userIds[i],
    role: user.role,
    role_source: "legacy",
    status: "active",
    source: "discord",
    discord_roles_json: json([]),
    joined_at: now,
    created_at: now,
    updated_at: now,
  });
});

const teamspaceId = ulid();
insert("teamspaces", {
  id: teamspaceId,
  name: "General",
  icon: "🎨",
  description: "Everything the server shares",
  access: "open",
  default_role: "editor",
  archived: 0,
  sort_index: 1024,
  workspace_id: workspaceId,
  created_at: now,
  updated_at: now,
});
for (const id of userIds)
  insert("teamspace_members", {
    teamspace_id: teamspaceId,
    user_id: id,
    role: id === userIds[0] ? "owner" : "editor",
    created_at: now,
    updated_at: now,
  });

const welcomeId = ulid();
insert("pages", {
  id: welcomeId,
  kind: "page",
  parent_type: "teamspace",
  parent_id: teamspaceId,
  database_id: null,
  teamspace_id: teamspaceId,
  workspace_id: workspaceId,
  title: "Welcome to Easel",
  icon_json: json({ type: "emoji", emoji: "👋" }),
  cover_json: json({ type: "gradient", id: "dusk", position: 50 }),
  full_width: 0,
  small_text: 0,
  font: "default",
  locked: 0,
  sort_index: 1024,
  created_by: userIds[0],
  last_edited_by: userIds[0],
  last_edited_at: now,
  archived: 0,
  properties_cache_json: json({}),
  created_at: now,
  updated_at: now,
});

const welcomeBlocks = [
  {
    id: ulid(),
    type: "heading",
    props: { level: 1 },
    content: [{ type: "text", text: "Welcome", styles: {} }],
    children: [],
  },
  {
    id: ulid(),
    type: "paragraph",
    props: {},
    content: [
      { type: "text", text: "This workspace runs on Easel. Press ", styles: {} },
      { type: "text", text: "/", styles: { code: true } },
      { type: "text", text: " anywhere to insert a block, or ", styles: {} },
      { type: "text", text: "Cmd+K", styles: { code: true } },
      { type: "text", text: " to jump to a page.", styles: {} },
    ],
    children: [],
  },
  {
    id: ulid(),
    type: "callout",
    props: { icon: "💡", color: "blue" },
    content: [
      {
        type: "text",
        text: "Everything here is yours — rename it, delete it, start again.",
        styles: {},
      },
    ],
    children: [],
  },
];

insert("page_documents", {
  page_id: welcomeId,
  snapshot_json: json(welcomeBlocks),
  yjs_state: null,
  plain_text: "Welcome This workspace runs on Easel.",
  snapshot_version: "1",
  updated_at: now,
});

const databaseId = ulid();
insert("pages", {
  id: databaseId,
  kind: "database",
  parent_type: "teamspace",
  parent_id: teamspaceId,
  database_id: null,
  teamspace_id: teamspaceId,
  workspace_id: workspaceId,
  title: "Art tasks",
  icon_json: json({ type: "emoji", emoji: "🖌️" }),
  cover_json: null,
  full_width: 0,
  small_text: 0,
  font: "default",
  locked: 0,
  sort_index: 2048,
  created_by: userIds[0],
  last_edited_by: userIds[0],
  last_edited_at: now,
  archived: 0,
  properties_cache_json: json({}),
  created_at: now,
  updated_at: now,
});
insert("page_documents", {
  page_id: databaseId,
  snapshot_json: json([]),
  plain_text: "",
  snapshot_version: "1",
  updated_at: now,
});

type PropSeed = {
  id: string;
  name: string;
  type: string;
  config: Record<string, unknown>;
  options?: { id: string; name: string; color: string; group?: string }[];
};

const titleProp = ulid();
const statusProp = ulid();
const tagsProp = ulid();
const dueProp = ulid();
const ownerProp = ulid();
const effortProp = ulid();
const doneProp = ulid();
const linkProp = ulid();
const emailProp = ulid();
const phoneProp = ulid();
const filesProp = ulid();
const idProp = ulid();
const formulaProp = ulid();
const createdProp = ulid();
const editedProp = ulid();
const createdByProp = ulid();
const editedByProp = ulid();
const placeProp = ulid();
const buttonProp = ulid();

const props: PropSeed[] = [
  { id: titleProp, name: "Name", type: "title", config: {} },
  {
    id: statusProp,
    name: "Status",
    type: "status",
    config: { showAs: "chip" },
    options: [
      { id: ulid(), name: "Backlog", color: "gray", group: "todo" },
      { id: ulid(), name: "Doing", color: "blue", group: "in_progress" },
      { id: ulid(), name: "Done", color: "green", group: "complete" },
    ],
  },
  {
    id: tagsProp,
    name: "Tags",
    type: "multi_select",
    config: {},
    options: [
      { id: ulid(), name: "Sketch", color: "purple" },
      { id: ulid(), name: "Inking", color: "orange" },
      { id: ulid(), name: "Colour", color: "pink" },
    ],
  },
  {
    id: dueProp,
    name: "Due",
    type: "date",
    config: { dateFormat: "default", timeFormat: "default" },
  },
  {
    id: ownerProp,
    name: "Owner",
    type: "person",
    config: { limit: "multiple", notifyOnAssign: true },
  },
  {
    id: effortProp,
    name: "Effort",
    type: "number",
    config: { format: "number", showAs: "bar", color: "blue", divideBy: 10 },
  },
  { id: doneProp, name: "Approved", type: "checkbox", config: {} },
  { id: linkProp, name: "Reference", type: "url", config: { showFullUrl: true } },
  { id: emailProp, name: "Contact", type: "email", config: {} },
  { id: phoneProp, name: "Phone", type: "phone", config: {} },
  { id: filesProp, name: "Files", type: "files", config: {} },
  { id: idProp, name: "ID", type: "unique_id", config: { prefix: "ART" } },
  {
    id: formulaProp,
    name: "Days left",
    type: "formula",
    config: { expression: 'dateBetween(prop("Due"), now(), "days")', resultType: "number" },
  },
  {
    id: createdProp,
    name: "Created",
    type: "created_time",
    config: { dateFormat: "full", timeFormat: "default" },
  },
  {
    id: editedProp,
    name: "Edited",
    type: "last_edited_time",
    config: { dateFormat: "full", timeFormat: "default" },
  },
  { id: createdByProp, name: "Created by", type: "created_by", config: {} },
  { id: editedByProp, name: "Edited by", type: "last_edited_by", config: {} },
  { id: placeProp, name: "Place", type: "place", config: {} },
  {
    id: buttonProp,
    name: "Mark done",
    type: "button",
    config: { label: "Mark done", actions: [] },
  },
];

props.forEach((prop, i) => {
  insert("properties", {
    id: prop.id,
    database_id: databaseId,
    name: prop.name,
    type: prop.type,
    description: null,
    config_json: json(prop.config),
    sort_index: (i + 1) * 1024,
    hidden_by_default: ["created_by", "last_edited_by", "place", "phone"].includes(prop.type)
      ? 1
      : 0,
    width: prop.type === "title" ? 280 : 180,
    created_at: now,
    updated_at: now,
  });
  (prop.options ?? []).forEach((option, oi) =>
    insert("select_options", {
      id: option.id,
      property_id: prop.id,
      name: option.name,
      color: option.color,
      sort_index: (oi + 1) * 1024,
      group: option.group ?? null,
      created_at: now,
      updated_at: now,
    }),
  );
});

insert("databases", {
  page_id: databaseId,
  is_inline: 0,
  description_json: null,
  title_property_id: titleProp,
  next_id: 4,
  dep_graph_json: json({ [dueProp]: [formulaProp] }),
  time_dependent: 1,
  created_at: now,
  updated_at: now,
});

const statusOptions = props.find((p) => p.id === statusProp)!.options!;
const tagOptions = props.find((p) => p.id === tagsProp)!.options!;

const tableView = ulid();
const boardView = ulid();
const calendarView = ulid();
const chartView = ulid();
const formView = ulid();

const visible = props
  .filter((p) => !["place", "phone", "created_by"].includes(p.type))
  .map((p) => p.id);

const views = [
  {
    id: tableView,
    name: "All tasks",
    layout: "table",
    isDefault: 1,
    options: { aggregations: { [effortProp]: "sum" }, openAs: "side", loadLimit: 50 },
    group: null,
  },
  {
    id: boardView,
    name: "By status",
    layout: "board",
    isDefault: 0,
    options: { cardPreview: "none", cardSize: "medium", openAs: "side" },
    group: { propertyId: statusProp },
  },
  {
    id: calendarView,
    name: "Calendar",
    layout: "calendar",
    isDefault: 0,
    options: { dateProperty: dueProp, mode: "month", startWeekOn: 1 },
    group: null,
  },
  {
    id: chartView,
    name: "Effort by status",
    layout: "chart",
    isDefault: 0,
    options: {
      chartType: "bar",
      xAxis: { propertyId: statusProp, sortBy: "xAxis", direction: "asc", limit: 20 },
      yAxis: { aggregation: "sum", propertyId: effortProp },
      showLegend: true,
      gridLines: true,
      height: "medium",
    },
    group: null,
  },
  { id: formView, name: "Submit a task", layout: "form", isDefault: 0, options: {}, group: null },
];

views.forEach((view, i) =>
  insert("views", {
    id: view.id,
    database_id: databaseId,
    name: view.name,
    layout: view.layout,
    icon: null,
    sort_index: (i + 1) * 1024,
    filter_json: null,
    sorts_json: json([]),
    group_json: view.group ? json(view.group) : null,
    sub_group_json: null,
    visible_properties_json: json(visible),
    options_json: json(view.options),
    is_default: view.isDefault,
    created_by: userIds[0],
    locked: 0,
    owner_block_id: null,
    owner_page_id: null,
    created_at: now,
    updated_at: now,
  }),
);

const formQuestion = (propertyId: string, label: string, required: boolean) => ({
  id: ulid(),
  type: "question",
  props: {
    propertyId,
    required,
    description: "",
    placeholder: "",
    inputOverride: "{}",
    conditional: "",
  },
  content: [{ type: "text", text: label, styles: {} }],
  children: [],
});

insert("forms", {
  view_id: formView,
  document_json: json([
    {
      id: ulid(),
      type: "heading",
      props: { level: 1 },
      content: [{ type: "text", text: "Submit a task", styles: {} }],
      children: [],
    },
    formQuestion(titleProp, "What needs doing?", true),
    formQuestion(statusProp, "Where is it up to?", false),
    formQuestion(dueProp, "When is it due?", false),
    formQuestion(filesProp, "Attach a reference", false),
  ]),
  settings_json: json({
    title: "Submit a task",
    submitLabel: "Submit",
    confirmationType: "message",
    confirmationMessage: "Thanks — the task has been added.",
    requireLogin: false,
    onePerUser: false,
    accepting: true,
    notifyInApp: true,
    notifyDiscord: false,
  }),
  public_token: "demoformtoken0001",
  created_at: now,
  updated_at: now,
});

const rows = [
  {
    title: "Cover illustration",
    status: 1,
    tags: [0, 2],
    effort: 6,
    due: 3,
    owner: 0,
    approved: 0,
  },
  { title: "Character line-up", status: 0, tags: [0], effort: 3, due: 9, owner: 1, approved: 0 },
  { title: "Background pass", status: 2, tags: [1, 2], effort: 8, due: -2, owner: 2, approved: 1 },
];

const rowIds = rows.map(() => ulid());

rows.forEach((row, i) => {
  const rowId = rowIds[i]!;
  const due = new Date(Date.now() + row.due * 86400000).toISOString();
  insert("pages", {
    id: rowId,
    kind: "page",
    parent_type: "database",
    parent_id: databaseId,
    database_id: databaseId,
    teamspace_id: teamspaceId,
    workspace_id: workspaceId,
    title: row.title,
    icon_json: null,
    cover_json: null,
    full_width: 0,
    small_text: 0,
    font: "default",
    locked: 0,
    sort_index: (i + 1) * 1024,
    created_by: userIds[row.owner],
    last_edited_by: userIds[row.owner],
    last_edited_at: now,
    archived: 0,
    properties_cache_json: json({
      __is_template: false,
      [titleProp]: row.title,
      [statusProp]: statusOptions[row.status]!.name,
    }),
    created_at: now,
    updated_at: now,
  });
  insert("page_documents", {
    page_id: rowId,
    snapshot_json: json([
      {
        id: ulid(),
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: `Notes for ${row.title}.`, styles: {} }],
        children: [],
      },
    ]),
    plain_text: `Notes for ${row.title}.`,
    snapshot_version: "1",
    updated_at: now,
  });

  const values: [string, unknown, string | null, number | null, string | null][] = [
    [titleProp, [{ type: "text", text: row.title, styles: {} }], row.title, null, null],
    [statusProp, statusOptions[row.status]!.id, statusOptions[row.status]!.name, null, null],
    [
      tagsProp,
      row.tags.map((t) => tagOptions[t]!.id),
      row.tags.map((t) => tagOptions[t]!.name).join(", "),
      row.tags.length,
      null,
    ],
    [dueProp, { start: due, hasTime: false }, due, new Date(due).getTime(), due],
    [ownerProp, [userIds[row.owner]], users[row.owner]!.name, 1, null],
    [effortProp, row.effort, String(row.effort), row.effort, null],
    [doneProp, !!row.approved, row.approved ? "Yes" : "No", row.approved, null],
    [idProp, { prefix: "ART", number: i + 1 }, `ART-${i + 1}`, i + 1, null],
    [
      formulaProp,
      Math.round((new Date(due).getTime() - Date.now()) / 86400000),
      String(Math.round((new Date(due).getTime() - Date.now()) / 86400000)),
      Math.round((new Date(due).getTime() - Date.now()) / 86400000),
      null,
    ],
  ];

  for (const [propertyId, value, text, number, date] of values)
    insert("property_values", {
      page_id: rowId,
      property_id: propertyId,
      value_json: json(value),
      value_text: text,
      value_number: number,
      value_date: date,
      value_date_end: null,
      updated_at: now,
    });
});

const searchRows: { pageId: string; title: string; plainText: string; properties: string }[] = [
  {
    pageId: welcomeId,
    title: "Welcome to Easel",
    plainText:
      "Welcome This workspace runs on Easel. Press / anywhere to insert a block, or Cmd+K to jump to a page. Everything here is yours — rename it, delete it, start again.",
    properties: "",
  },
  { pageId: databaseId, title: "Art tasks", plainText: "", properties: "" },
  ...rows.map((row, i) => ({
    pageId: rowIds[i]!,
    title: row.title,
    plainText: `Notes for ${row.title}.`,
    properties: [
      row.title,
      statusOptions[row.status]!.name,
      row.tags.map((t) => tagOptions[t]!.name).join(" "),
    ].join(" "),
  })),
];

const searchToken = `w${workspaceId.toLowerCase()}`;

searchRows.forEach((entry, i) => {
  statements.push(`DELETE FROM search_fts WHERE rowid = ${i + 1};`);
  statements.push(
    `INSERT OR REPLACE INTO search_rowmap (rowid, page_id, workspace_id) VALUES (${i + 1}, ${q(entry.pageId)}, ${q(workspaceId)});`,
  );
  statements.push(
    `INSERT INTO search_fts (rowid, ws, title, plain_text, properties_text) VALUES (${i + 1}, ${q(searchToken)}, ${q(entry.title)}, ${q(entry.plainText)}, ${q(entry.properties)});`,
  );
});

const dir = mkdtempSync(join(tmpdir(), "easel-seed-"));
const file = process.env.EASEL_SEED_KEEP ? "seed-debug.sql" : join(dir, "seed.sql");
writeFileSync(file, statements.join("\n"));

console.log(`Seeding ${statements.length} rows…`);
execFileSync(
  "npx",
  ["wrangler", "d1", "execute", "easel", remote ? "--remote" : "--local", `--file=${file}`],
  { stdio: "inherit", env: { ...process.env, CI: "1" } },
);
console.log("Seed complete. Sign in, then open “Welcome to Easel”.");
