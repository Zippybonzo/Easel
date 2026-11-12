import { filterReferencedProperties } from "@/database/filters";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { localCached, localDelete } from "../cache/local";
import { all, first, run } from "../db/client";
import { propertyMap } from "../db/queries/database";
import { workspaceOfPage } from "../db/queries/lookup";
import { requireLinkedValues } from "../db/queries/row-writes";
import { atLeast, requirePermission, resolvePagePermission } from "../permissions";
import { activeMemberIds, getMembership } from "../tenancy/workspaces";
import {
  type Interest,
  interestOf,
  isDiscordWebhookUrl,
  maskWebhookUrl,
  nextRunFor,
  specError,
} from "./logic";
import type {
  Action,
  AutomationDTO,
  AutomationInput,
  AutomationSpec,
  Trigger,
  ValueSpec,
} from "./types";

export const MAX_AUTOMATIONS_PER_DATABASE = 25;
const INTEREST_TTL_MS = 30_000;

export type AutomationRecord = {
  id: string;
  workspace_id: string;
  database_id: string;
  name: string;
  enabled: number;
  trigger_json: string;
  actions_json: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_run_at: string | null;
  run_count: number;
  last_error: string | null;
  next_run_at: string | null;
};

const parse = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

export const parseSpec = (text: string): AutomationSpec => {
  const stored = parse<Partial<AutomationSpec>>(text, {});
  return {
    triggers: Array.isArray(stored.triggers) ? stored.triggers : [],
    filter: stored.filter ?? null,
  };
};

export const specOf = (record: Pick<AutomationRecord, "trigger_json">): AutomationSpec =>
  parseSpec(record.trigger_json);

export const actionsOf = (record: AutomationRecord): Action[] =>
  parse<Action[]>(record.actions_json, []);

export function toDTO(record: AutomationRecord): AutomationDTO {
  const spec = specOf(record);
  return {
    id: record.id,
    databaseId: record.database_id,
    name: record.name,
    enabled: record.enabled === 1,
    triggers: spec.triggers,
    filter: spec.filter,
    actions: actionsOf(record).map((action) =>
      action.type === "discord" && action.target === "custom"
        ? {
            type: "discord",
            target: "custom",
            message: action.message,
            keepUrl: true,
            urlHint: action.url ? maskWebhookUrl(action.url) : undefined,
          }
        : action,
    ),
    createdBy: record.created_by,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    lastRunAt: record.last_run_at,
    runCount: record.run_count,
    lastError: record.last_error,
  };
}

const interestKey = (databaseId: string) => `automations:interest:${databaseId}`;

export const invalidateInterest = (databaseId: string) => localDelete(interestKey(databaseId));

export function databaseInterest(databaseId: string): Promise<Interest> {
  return localCached(interestKey(databaseId), INTEREST_TTL_MS, async () => {
    const rows = await all<{ trigger_json: string }>(
      "SELECT trigger_json FROM database_automations WHERE database_id = ? AND enabled = 1",
      [databaseId],
    );
    return interestOf(rows.map((r) => specOf(r)));
  });
}

export async function listAutomations(
  databaseId: string,
  workspaceId: string,
): Promise<AutomationRecord[]> {
  return all<AutomationRecord>(
    "SELECT * FROM database_automations WHERE database_id = ? AND workspace_id = ? ORDER BY created_at",
    [databaseId, workspaceId],
  );
}

export async function getAutomation(
  id: string,
  databaseId: string,
  workspaceId: string,
): Promise<AutomationRecord | null> {
  return first<AutomationRecord>(
    "SELECT * FROM database_automations WHERE id = ? AND database_id = ? AND workspace_id = ?",
    [id, databaseId, workspaceId],
  );
}

export async function requireAutomationManager(
  user: SessionUser,
  databaseId: string,
): Promise<{ workspaceId: string }> {
  await requirePermission(user, databaseId, "full");
  const workspaceId = await workspaceOfPage(databaseId);
  if (!workspaceId) throw notFound("Database not found");
  const kind = await first<{ kind: string }>("SELECT kind FROM pages WHERE id = ?", [databaseId]);
  if (kind?.kind !== "database") throw notFound("Database not found");
  const membership = await getMembership(workspaceId, user.id);
  if (!membership || membership.status !== "active" || membership.role === "guest")
    throw forbidden("Only workspace members with full access can manage automations");
  return { workspaceId };
}

function checkStatic(props: Map<string, PropertyDTO>, values: Record<string, ValueSpec>) {
  const patch: Record<string, unknown> = {};
  for (const [propId, spec] of Object.entries(values)) {
    const prop = props.get(propId);
    if (!prop) throw badRequest("An action refers to a property that no longer exists");
    const core = propertyType(prop.type);
    if (core.isComputed && !["formula", "rollup", "unique_id"].includes(prop.type))
      throw badRequest(`${prop.name} cannot be set by an automation`);
    if (["formula", "rollup", "unique_id", "button", "verification", "files"].includes(prop.type))
      throw badRequest(`${prop.name} cannot be set by an automation`);
    const error = specError(prop, spec);
    if (error) throw badRequest(error);
    if (spec.kind !== "value") continue;
    if (["select", "status", "multi_select"].includes(prop.type)) {
      const ids = new Set((prop.options ?? []).map((o) => o.id));
      const chosen = Array.isArray(spec.value) ? spec.value : spec.value ? [spec.value] : [];
      if (chosen.some((id) => typeof id !== "string" || !ids.has(id)))
        throw badRequest(`${prop.name}: choose one of the existing options`);
    }
    const checked = core.validate(spec.value, prop.config);
    if (!checked.ok) throw badRequest(`${prop.name}: ${checked.error}`);
    patch[propId] = checked.value;
  }
  return patch;
}

export async function validateAutomation(
  user: SessionUser,
  workspaceId: string,
  databaseId: string,
  input: AutomationInput,
  existing: AutomationRecord | null,
): Promise<{ spec: AutomationSpec; actions: Action[] }> {
  const props = await propertyMap(databaseId);

  for (const trigger of input.triggers) {
    if (trigger.type === "property_edited") {
      const prop = props.get(trigger.propertyId);
      if (!prop) throw badRequest("The trigger refers to a property that no longer exists");
      if (
        trigger.to &&
        !propertyType(prop.type).filterOperators.includes(trigger.to.operator as never)
      )
        throw badRequest(`${prop.name}: unsupported condition`);
    }
    if (trigger.type === "schedule")
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: trigger.timezone });
      } catch {
        throw badRequest("Unknown time zone");
      }
  }

  const filter = input.filter?.conditions?.length ? input.filter : null;
  for (const id of filterReferencedProperties(filter))
    if (!props.has(id)) throw badRequest("A condition refers to a property that no longer exists");

  const previous = existing ? actionsOf(existing) : [];
  const actions: Action[] = [];
  for (const [index, action] of input.actions.entries()) {
    if (action.type === "set_properties") {
      if (!Object.keys(action.values).length)
        throw badRequest("Choose at least one property to set");
      const patch = checkStatic(props, action.values);
      await requireLinkedValues(user, databaseId, patch);
      actions.push(action);
    } else if (action.type === "add_page") {
      await requirePermission(user, action.databaseId, "edit");
      const target = await first<{ kind: string; workspace_id: string | null }>(
        "SELECT kind, workspace_id FROM pages WHERE id = ?",
        [action.databaseId],
      );
      if (target?.kind !== "database" || target.workspace_id !== workspaceId)
        throw badRequest("Pages can only be added to a database in this workspace");
      const patch = checkStatic(await propertyMap(action.databaseId), action.values);
      await requireLinkedValues(user, action.databaseId, patch);
      actions.push(action);
    } else if (action.type === "notify") {
      for (const id of action.propertyIds)
        if (props.get(id)?.type !== "person")
          throw badRequest("Notify people using a person property");
      const active = await activeMemberIds(workspaceId, action.userIds);
      if (action.userIds.some((id) => !active.has(id)))
        throw badRequest("Some of these people are not members of this workspace");
      if (!action.propertyIds.length && !action.userIds.length && !action.author)
        throw badRequest("Choose who to notify");
      actions.push(action);
    } else if (action.type === "run_operation") {
      const operation = await first<{ spec_json: string }>(
        "SELECT spec_json FROM data_operations WHERE id = ? AND database_id = ? AND workspace_id = ?",
        [action.operationId, databaseId, workspaceId],
      );
      if (!operation) throw badRequest("The saved operation no longer exists");
      actions.push({ type: "run_operation", operationId: action.operationId });
    } else {
      if (action.target === "workspace") {
        actions.push({ type: "discord", target: "workspace", message: action.message });
        continue;
      }
      let url = action.url?.trim();
      if (!url && action.keepUrl) {
        const old = previous[index];
        url = old?.type === "discord" && old.target === "custom" ? old.url : undefined;
      }
      if (!isDiscordWebhookUrl(url))
        throw badRequest("Enter a Discord webhook URL (https://discord.com/api/webhooks/…)");
      actions.push({ type: "discord", target: "custom", url, message: action.message });
    }
  }

  return { spec: { triggers: input.triggers as Trigger[], filter }, actions };
}

export async function createAutomation(
  user: SessionUser,
  databaseId: string,
  workspaceId: string,
  input: AutomationInput,
): Promise<AutomationRecord> {
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM database_automations WHERE database_id = ? AND workspace_id = ?",
    [databaseId, workspaceId],
  );
  if ((count?.n ?? 0) >= MAX_AUTOMATIONS_PER_DATABASE)
    throw badRequest(`A database can have at most ${MAX_AUTOMATIONS_PER_DATABASE} automations`);
  const { spec, actions } = await validateAutomation(user, workspaceId, databaseId, input, null);
  const now = nowIso();
  const enabled = input.enabled === false ? 0 : 1;
  const id = newId();
  await run(
    `INSERT INTO database_automations (id, workspace_id, database_id, name, enabled, trigger_json, actions_json, created_by, created_at, updated_at, run_count, next_run_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [
      id,
      workspaceId,
      databaseId,
      input.name,
      enabled,
      JSON.stringify(spec),
      JSON.stringify(actions),
      user.id,
      now,
      now,
      enabled ? nextRunFor(spec.triggers, new Date()) : null,
    ],
  );
  invalidateInterest(databaseId);
  return (await getAutomation(id, databaseId, workspaceId))!;
}

export async function updateAutomation(
  user: SessionUser,
  existing: AutomationRecord,
  input: Partial<AutomationInput> & { enabled?: boolean },
): Promise<AutomationRecord> {
  const current = specOf(existing);
  const full: AutomationInput = {
    name: input.name ?? existing.name,
    triggers: input.triggers ?? (current.triggers as AutomationInput["triggers"]),
    filter: input.filter === undefined ? current.filter : input.filter,
    actions: input.actions ?? (actionsOf(existing) as AutomationInput["actions"]),
  };
  const structural = !!(input.triggers || input.actions || input.filter !== undefined);
  let spec = current;
  let actions = actionsOf(existing);
  if (structural) {
    const checked = await validateAutomation(
      user,
      existing.workspace_id,
      existing.database_id,
      full,
      existing,
    );
    spec = checked.spec;
    actions = checked.actions;
  }
  const enabled = input.enabled === undefined ? existing.enabled === 1 : input.enabled;
  const reenabled = enabled && existing.enabled === 0;
  const owner = reenabled ? user.id : existing.created_by;
  const now = nowIso();
  await run(
    `UPDATE database_automations SET name = ?, enabled = ?, trigger_json = ?, actions_json = ?, created_by = ?, updated_at = ?, next_run_at = ?,
       last_error = CASE WHEN ? THEN NULL ELSE last_error END
     WHERE id = ? AND workspace_id = ?`,
    [
      full.name,
      enabled ? 1 : 0,
      JSON.stringify(spec),
      JSON.stringify(actions),
      owner,
      now,
      enabled ? nextRunFor(spec.triggers, new Date()) : null,
      reenabled || structural ? 1 : 0,
      existing.id,
      existing.workspace_id,
    ],
  );
  invalidateInterest(existing.database_id);
  return (await getAutomation(existing.id, existing.database_id, existing.workspace_id))!;
}

export async function deleteAutomation(existing: AutomationRecord): Promise<void> {
  await run("DELETE FROM database_automations WHERE id = ? AND workspace_id = ?", [
    existing.id,
    existing.workspace_id,
  ]);
  invalidateInterest(existing.database_id);
}

export async function disableAutomation(
  existing: Pick<AutomationRecord, "id" | "workspace_id" | "database_id">,
  reason: string,
): Promise<void> {
  await run(
    "UPDATE database_automations SET enabled = 0, next_run_at = NULL, last_error = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    [reason.slice(0, 300), nowIso(), existing.id, existing.workspace_id],
  );
  invalidateInterest(existing.database_id);
}

export async function creatorCanRun(
  creator: SessionUser | null,
  workspaceId: string,
  databaseId: string,
): Promise<string | null> {
  if (!creator) return "The automation's creator no longer exists";
  const membership = await getMembership(workspaceId, creator.id);
  if (!membership || membership.status !== "active" || membership.role === "guest")
    return "The automation's creator is no longer a member of this workspace";
  const level = await resolvePagePermission(creator, databaseId, { skipCache: true });
  if (!atLeast(level, "edit")) return "The automation's creator no longer has edit access";
  return null;
}
