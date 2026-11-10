import { evaluateFilter } from "@/database/filters";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { nowIso } from "@/lib/time";
import { workspaceWebhookUrl } from "../auth/discord";
import type { SessionUser } from "../auth/session";
import { env } from "../cf";
import { changedRecord, publishRowsLazily } from "../collab/database";
import { runForRows } from "../data-ops/execute";
import { getOperation, specOfRecord } from "../data-ops/store";
import { all, run } from "../db/client";
import { propertyMap } from "../db/queries/database";
import { fetchUsers, workspaceOfPage } from "../db/queries/lookup";
import { createNotification } from "../db/queries/notifications";
import { createRow, requireLinkedValues } from "../db/queries/row-writes";
import { loadRow, loadRows, queryRows } from "../db/queries/rows";
import { setPropertyValues } from "../db/queries/values";
import { sessionUserById } from "../files";
import { atLeast, resolvePagePermission, resolvePagePermissions } from "../permissions";
import { enqueue } from "../queue/producer";
import type { Job } from "../queue/types";
import { activeMemberIds, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import type { WorkspaceRecord } from "../tenancy/workspaces";
import {
  STANDARD_VARIABLES,
  isDiscordWebhookUrl,
  renderTemplate,
  resolveSpec,
  triggerMatches,
  variableMap,
} from "./logic";
import {
  type AutomationRecord,
  actionsOf,
  creatorCanRun,
  disableAutomation,
  specOf,
} from "./store";
import {
  type Action,
  MAX_MESSAGE,
  NOTIFY_LIMIT,
  RUNS_PER_HOUR,
  SCHEDULE_ROW_LIMIT,
  type ValueSpec,
} from "./types";

type AutomationJob = Extract<Job, { type: "automation" }>;

type Context = {
  record: AutomationRecord;
  workspace: WorkspaceRecord;
  creator: SessionUser;
  databaseId: string;
  props: Map<string, PropertyDTO>;
  rows: RowDTO[];
  single: boolean;
  actorId: string | null;
  depth: number;
  now: Date;
  variables?: Map<string, string>;
};

const DISCORD_TIMEOUT = 8000;

export async function takeRun(workspaceId: string, now = new Date()): Promise<boolean> {
  const bucket = now.toISOString().slice(0, 13);
  const rows = await all<{ runs: number }>(
    `INSERT INTO automation_rate (workspace_id, bucket, runs) VALUES (?, ?, 1)
     ON CONFLICT(workspace_id, bucket) DO UPDATE SET runs = runs + 1 RETURNING runs`,
    [workspaceId, bucket],
  );
  return (rows[0]?.runs ?? 1) <= RUNS_PER_HOUR;
}

export async function postDiscordWebhook(url: string, content: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCORD_TIMEOUT);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!res.ok) throw new Error(`Discord rejected the message (${res.status})`);
  } finally {
    clearTimeout(timer);
  }
}

const authorId = (id: string | null | undefined) => (id && id !== "system" ? id : null);

async function finish(record: AutomationRecord, error: string | null): Promise<void> {
  await run(
    "UPDATE database_automations SET last_run_at = ?, run_count = run_count + 1, last_error = ? WHERE id = ? AND workspace_id = ?",
    [nowIso(), error ? error.slice(0, 300) : null, record.id, record.workspace_id],
  );
}

async function note(record: AutomationRecord, error: string): Promise<void> {
  await run("UPDATE database_automations SET last_error = ? WHERE id = ? AND workspace_id = ?", [
    error.slice(0, 300),
    record.id,
    record.workspace_id,
  ]);
}

export async function handleAutomationJob(job: AutomationJob): Promise<void> {
  const workspaceId = await workspaceOfPage(job.databaseId);
  if (!workspaceId) return;
  const workspace = await getWorkspaceById(workspaceId);
  if (!workspace || !isUsable(workspace)) return;

  const records = job.automationId
    ? await all<AutomationRecord>(
        "SELECT * FROM database_automations WHERE id = ? AND database_id = ? AND workspace_id = ? AND enabled = 1",
        [job.automationId, job.databaseId, workspaceId],
      )
    : await all<AutomationRecord>(
        "SELECT * FROM database_automations WHERE database_id = ? AND workspace_id = ? AND enabled = 1 ORDER BY created_at",
        [job.databaseId, workspaceId],
      );
  if (!records.length) return;

  let row: RowDTO | null = null;
  if (job.event !== "schedule") {
    if (!job.pageId) return;
    row = await loadRow(job.pageId, job.databaseId);
    if (!row || row.archived || row.isTemplate) return;
  }

  const props = await propertyMap(job.databaseId);
  for (const record of records) {
    try {
      await runOne(job, record, workspace, props, row);
    } catch (error) {
      console.error("automation failed", record.id, error);
      await finish(record, (error as Error)?.message || "The automation failed");
    }
  }
}

async function runOne(
  job: AutomationJob,
  record: AutomationRecord,
  workspace: WorkspaceRecord,
  props: Map<string, PropertyDTO>,
  row: RowDTO | null,
): Promise<void> {
  const now = new Date();
  const spec = specOf(record);
  const event = { type: job.event, propertyIds: job.propertyIds };
  if (
    !spec.triggers.some((t) =>
      triggerMatches(t, event, row, props, { now, userId: record.created_by }),
    )
  )
    return;

  const creator = await sessionUserById(record.created_by);
  const denied = await creatorCanRun(creator, workspace.id, job.databaseId);
  if (denied || !creator) {
    await disableAutomation(record, denied ?? "The automation's creator no longer exists");
    return;
  }

  let rows: RowDTO[];
  if (job.event === "schedule") {
    const found = await queryRows({
      databaseId: job.databaseId,
      filter: spec.filter,
      limit: SCHEDULE_ROW_LIMIT,
      includeAggregations: false,
      userId: creator.id,
      viewer: creator,
    });
    rows = await loadRows(
      found.rows.map((r) => r.id),
      job.databaseId,
    );
  } else {
    rows =
      row && evaluateFilter(row, spec.filter, { properties: props, now, userId: creator.id })
        ? [row]
        : [];
    if (!rows.length) return;
  }

  if (!(await takeRun(workspace.id, now))) {
    await note(
      record,
      `Skipped: this workspace reached ${RUNS_PER_HOUR} automation runs this hour`,
    );
    return;
  }

  const context: Context = {
    record,
    workspace,
    creator,
    databaseId: job.databaseId,
    props,
    rows,
    single: job.event !== "schedule",
    actorId: authorId(job.actorId),
    depth: (job.depth ?? 0) + 1,
    now,
  };

  let failure: string | null = null;
  for (const action of actionsOf(record)) {
    try {
      await runAction(action, context);
    } catch (error) {
      failure = (error as Error)?.message || "An action failed";
      break;
    }
  }
  await finish(record, failure);
}

function buildPatch(
  values: Record<string, ValueSpec>,
  props: Map<string, PropertyDTO>,
  context: Context,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [propId, spec] of Object.entries(values)) {
    const prop = props.get(propId);
    if (!prop) continue;
    const resolved = resolveSpec(prop, spec, {
      now: context.now,
      creatorId: context.creator.id,
      authorId: context.actorId,
    });
    if (resolved.ok) patch[propId] = resolved.value;
  }
  return patch;
}

async function runAction(action: Action, context: Context): Promise<void> {
  switch (action.type) {
    case "set_properties":
      return setProperties(action, context);
    case "add_page":
      return addPage(action, context);
    case "notify":
      return notify(action, context);
    case "discord":
      return sendDiscord(action, context);
    case "run_operation":
      return runOperation(action, context);
  }
}

async function runOperation(
  action: Extract<Action, { type: "run_operation" }>,
  context: Context,
): Promise<void> {
  const record = await getOperation(action.operationId, context.databaseId, context.workspace.id);
  if (!record) throw new Error("The saved operation no longer exists");
  await runForRows(
    context.creator,
    specOfRecord(record),
    context.rows.map((r) => r.id),
  );
}

async function setProperties(
  action: Extract<Action, { type: "set_properties" }>,
  context: Context,
): Promise<void> {
  const patch = buildPatch(action.values, context.props, context);
  if (!Object.keys(patch).length) return;
  const levels = await resolvePagePermissions(
    context.creator,
    context.rows.map((r) => r.id),
    { skipCache: true },
  );
  for (const row of context.rows) {
    if (!atLeast(levels.get(row.id) ?? "none", "edit")) continue;
    await requireLinkedValues(context.creator, context.databaseId, patch, [row.id]);
    await setPropertyValues(row.id, context.databaseId, patch, context.creator.id, {
      automationDepth: context.depth,
    });
    await enqueue({ type: "index_page", pageId: row.id });
    publishRowsLazily(context.creator.id, context.databaseId, async () => {
      const fresh = await loadRow(row.id, context.databaseId);
      return fresh ? [changedRecord(fresh, Object.keys(patch))] : [];
    });
  }
}

async function addPage(
  action: Extract<Action, { type: "add_page" }>,
  context: Context,
): Promise<void> {
  if ((await workspaceOfPage(action.databaseId)) !== context.workspace.id)
    throw new Error("The target database is in a different workspace");
  const level = await resolvePagePermission(context.creator, action.databaseId, {
    skipCache: true,
  });
  if (!atLeast(level, "edit"))
    throw new Error("The automation's creator can no longer add pages to the target database");
  const targetProps = await propertyMap(action.databaseId);
  const patch = buildPatch(action.values, targetProps, context);
  await requireLinkedValues(context.creator, action.databaseId, patch);
  const variables = await variablesOf(context);
  const title = action.title ? renderTemplate(action.title, variables).trim().slice(0, 500) : "";
  await createRow({
    databaseId: action.databaseId,
    values: patch,
    actorId: context.creator.id,
    title: title || undefined,
    automationDepth: context.depth,
  });
}

async function notify(
  action: Extract<Action, { type: "notify" }>,
  context: Context,
): Promise<void> {
  const recipients = new Set<string>(action.userIds);
  if (action.author && context.actorId) recipients.add(context.actorId);
  for (const propId of action.propertyIds)
    for (const row of context.rows) {
      const value = row.values[propId];
      if (Array.isArray(value))
        for (const id of value) if (typeof id === "string") recipients.add(id);
    }
  const active = await activeMemberIds(context.workspace.id, [...recipients].slice(0, 200));
  const targets = [...recipients].filter((id) => active.has(id)).slice(0, NOTIFY_LIMIT);
  if (!targets.length) return;
  const pageId = context.single ? context.rows[0]!.id : context.databaseId;
  const variables = await variablesOf(context);
  const snippet = (
    action.message ? renderTemplate(action.message, variables) : context.record.name
  ).slice(0, 300);
  for (const userId of targets) {
    if ((await resolvePagePermission({ id: userId } as SessionUser, pageId)) === "none") continue;
    await createNotification({
      userId,
      workspaceId: context.workspace.id,
      kind: "automation",
      pageId,
      actorId: null,
      payload: {
        snippet,
        automationId: context.record.id,
        automationName: context.record.name,
        databaseId: context.databaseId,
      },
    });
  }
}

async function sendDiscord(
  action: Extract<Action, { type: "discord" }>,
  context: Context,
): Promise<void> {
  let url: string | null | undefined;
  if (action.target === "custom") {
    if (!isDiscordWebhookUrl(action.url)) throw new Error("The Discord webhook URL is not valid");
    url = action.url;
  } else {
    url = workspaceWebhookUrl(context.workspace);
    if (!url) throw new Error("This workspace has no Discord webhook configured");
  }
  const content = renderTemplate(action.message, await variablesOf(context))
    .trim()
    .slice(0, MAX_MESSAGE);
  if (!content) return;
  await postDiscordWebhook(url, content);
}

async function variablesOf(context: Context): Promise<Map<string, string>> {
  if (context.variables) return context.variables;
  const single = context.single ? context.rows[0]! : null;
  const database = await all<{ title: string }>("SELECT title FROM pages WHERE id = ?", [
    context.databaseId,
  ]);
  const author = context.actorId ? await sessionUserById(context.actorId) : null;
  const base = env().APP_URL;
  const entries: Record<string, string> = {
    Page: single ? single.title || "Untitled" : `${context.rows.length} pages`,
    Author: author ? author.globalName || author.username : "Someone",
    Database: database[0]?.title || "Untitled",
    Link: `${base}/${single ? single.id : context.databaseId}`,
    Count: String(context.rows.length),
  };
  if (single) {
    const userIds = new Set<string>();
    for (const [id, prop] of context.props)
      if (["person", "created_by", "last_edited_by"].includes(prop.type))
        for (const user of (single.values[id] as string[]) ?? []) userIds.add(user);
    const users = await fetchUsers([...userIds], context.workspace.id);
    for (const [id, prop] of context.props) {
      if (prop.name in entries || (STANDARD_VARIABLES as readonly string[]).includes(prop.name))
        continue;
      let text = "";
      try {
        text = propertyType(prop.type).toText(single.values[id] as never, prop.config, {
          options: prop.options,
          users,
        });
      } catch {}
      entries[prop.name] = text ?? "";
    }
  }
  context.variables = variableMap(entries);
  return context.variables;
}
