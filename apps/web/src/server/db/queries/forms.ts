import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { applyOverride } from "@/forms/overrides";
import {
  type Conditional,
  evaluateConditional as evaluateConditionalRules,
  parseJsonProp,
  questionIdsIn,
  splitSections,
  visitedSections,
} from "@/forms/sections";
import { AppError, badRequest, forbidden, notFound } from "@/lib/errors";
import { hmacHex } from "@/lib/hash";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import { env } from "../../cf";
import { sessionUserById } from "../../files";
import { fillElapsedMs, issueFillToken, requireFileAnswers } from "../../forms/rules";
import { enqueue } from "../../queue/producer";
import { rateLimit } from "../../rate-limit";
import {
  activeMemberIds,
  getMembership,
  getWorkspaceById,
  isUsable,
} from "../../tenancy/workspaces";
import { all, db } from "../client";
import { type FormSettings, formSubmissions, forms, pages, views } from "../schema";
import { recordActivity } from "./activity";
import { loadProperties } from "./database";
import { inSameWorkspace, lookupContext, workspaceOfPage } from "./lookup";
import { createRow, requireLinkedValues } from "./row-writes";
import { requireRowsOf } from "./rows";

export type FormQuestion = {
  id: string;
  propertyId: string;
  label: any[];
  description?: string;
  required: boolean;
  placeholder?: string;
  inputOverride?: Record<string, any>;
  conditional?: Conditional;
};

export type FormDTO = {
  viewId: string;
  databaseId: string;
  document: any[];
  settings: FormSettings;
  publicToken: string;
  properties: PropertyDTO[];
};

export async function loadForm(viewId: string): Promise<FormDTO> {
  const [form, view] = await Promise.all([
    db().query.forms.findFirst({ where: eq(forms.viewId, viewId) }),
    db().query.views.findFirst({ where: eq(views.id, viewId) }),
  ]);
  if (!form || !view) throw notFound("Form not found");
  return {
    viewId,
    databaseId: view.databaseId,
    document: form.documentJson ?? [],
    settings: form.settingsJson,
    publicToken: form.publicToken,
    properties: await loadProperties(view.databaseId),
  };
}

const PUBLIC_SETTINGS = [
  "title",
  "description",
  "submitLabel",
  "confirmationType",
  "confirmationMessage",
  "redirectUrl",
  "requireLogin",
  "accepting",
  "allowAnother",
  "closesAt",
  "anonymousResponses",
  "coverJson",
  "iconJson",
] as const;

const PUBLIC_CONFIG = [
  "format",
  "numberFormat",
  "decimals",
  "precision",
  "min",
  "max",
  "includeTime",
  "dateFormat",
  "timeFormat",
  "multiple",
  "maxLength",
  "maxCount",
  "maxSizeBytes",
  "accept",
] as const;

export type PublicFormDTO = {
  viewId: string;
  document: any[];
  settings: Partial<FormSettings> & { allowAnother?: boolean };
  publicToken: string;
  properties: PropertyDTO[];
  members?: { id: string; name: string }[];
};

const SIGNED_IN_ONLY_TYPES = new Set(["person", "files"]);

export function toPublicForm(form: FormDTO): PublicFormDTO {
  const asked = new Set(extractQuestions(form.document).map((q) => q.propertyId));
  const signedIn = !!form.settings.requireLogin;
  const settings: Record<string, unknown> = {};
  for (const key of PUBLIC_SETTINGS)
    if ((form.settings as any)[key] !== undefined) settings[key] = (form.settings as any)[key];
  return {
    viewId: form.viewId,
    document: form.document,
    settings,
    publicToken: form.publicToken,
    properties: form.properties
      .filter(
        (p) =>
          asked.has(p.id) &&
          propertyType(p.type).formSupported &&
          (signedIn || !SIGNED_IN_ONLY_TYPES.has(p.type)),
      )
      .map((p) => {
        const config: Record<string, unknown> = {};
        for (const key of PUBLIC_CONFIG)
          if (p.config?.[key] !== undefined) config[key] = p.config[key];
        return {
          id: p.id,
          databaseId: "",
          name: p.name,
          type: p.type,
          description: p.description ?? null,
          config,
          sortIndex: p.sortIndex,
          hiddenByDefault: false,
          options: p.options?.map((o) => ({
            id: o.id,
            name: o.name,
            color: o.color,
            sortIndex: o.sortIndex,
            group: o.group ?? null,
          })),
        };
      }),
  };
}

export type FormClosedReason = "closed" | "date" | "limit";

export type PublicFormAccess =
  | { state: "missing" }
  | { state: "signin"; form: PublicFormDTO; workspaceName: string }
  | { state: "members_only"; form: PublicFormDTO; workspaceName: string }
  | { state: "closed"; form: PublicFormDTO; workspaceName: string; reason: FormClosedReason }
  | { state: "ok"; form: PublicFormDTO; workspaceName: string; fillToken: string | null };

export function closedReason(
  settings: Partial<FormSettings>,
  responses: number,
  now = Date.now(),
): FormClosedReason | null {
  if (settings.accepting === false) return "closed";
  if (settings.closesAt && new Date(settings.closesAt).getTime() < now) return "date";
  if (settings.responseLimit && responses >= settings.responseLimit) return "limit";
  return null;
}

async function responseCount(viewId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM form_submissions WHERE form_view_id = ?",
    [viewId],
  );
  return rows[0]?.n ?? 0;
}

async function workspaceMembers(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const rows = await all<{
    id: string;
    username: string;
    global_name: string | null;
    discord_nick: string | null;
  }>(
    `SELECT u.id, u.username, u.global_name, m.discord_nick FROM workspace_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ? AND m.status = 'active' AND m.role != 'guest'
     ORDER BY COALESCE(m.discord_nick, u.global_name, u.username) LIMIT 300`,
    [workspaceId],
  );
  return rows.map((r) => ({ id: r.id, name: r.discord_nick ?? r.global_name ?? r.username }));
}

export async function resolvePublicForm(
  token: string,
  userId: string | null,
): Promise<PublicFormAccess> {
  const full = await loadFormByToken(token);
  if (!full) return { state: "missing" };
  const workspaceId = await workspaceOfPage(full.databaseId);
  const workspace = workspaceId ? await getWorkspaceById(workspaceId) : null;
  if (!workspaceId || !workspace || !isUsable(workspace)) return { state: "missing" };
  const form = toPublicForm(full);
  const workspaceName = workspace.name;
  if (full.settings.requireLogin) {
    if (!userId) return { state: "signin", form, workspaceName };
    const membership = await getMembership(workspaceId, userId);
    if (membership?.status !== "active" || membership.role === "guest")
      return { state: "members_only", form, workspaceName };
    if (form.properties.some((p) => p.type === "person"))
      form.members = await workspaceMembers(workspaceId);
  } else if (!userId && workspace.settingsJson.allowAnonymousForms === false)
    return { state: "signin", form, workspaceName };

  const settings = full.settings;
  const reason = closedReason(
    settings,
    settings.responseLimit ? await responseCount(full.viewId) : 0,
  );
  if (reason) return { state: "closed", form, workspaceName, reason };
  const fillToken = settings.minFillSeconds
    ? await issueFillToken(env().SESSION_SECRET, full.viewId)
    : null;
  return { state: "ok", form, workspaceName, fillToken };
}

export async function loadFormByToken(token: string): Promise<FormDTO | null> {
  const form = await db().query.forms.findFirst({ where: eq(forms.publicToken, token) });
  if (!form) return null;
  return loadForm(form.viewId);
}

export async function updateForm(
  viewId: string,
  patch: { document?: any[]; settings?: Partial<FormSettings>; regenerateToken?: boolean },
): Promise<FormDTO> {
  const existing = await db().query.forms.findFirst({ where: eq(forms.viewId, viewId) });
  if (!existing) throw notFound("Form not found");
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.document) set.documentJson = patch.document;
  if (patch.settings) set.settingsJson = { ...existing.settingsJson, ...patch.settings };
  if (patch.regenerateToken) set.publicToken = shortToken(16);
  await db().update(forms).set(set).where(eq(forms.viewId, viewId));
  return loadForm(viewId);
}

export function extractQuestions(document: any[]): FormQuestion[] {
  const out: FormQuestion[] = [];
  const walk = (blocks: any[]) => {
    for (const block of blocks ?? []) {
      if (block.type === "question" && block.props?.propertyId)
        out.push({
          id: block.id,
          propertyId: block.props.propertyId,
          label: block.content ?? [],
          description: block.props.description,
          required: !!block.props.required,
          placeholder: block.props.placeholder,
          inputOverride: parseJsonProp<Record<string, any> | undefined>(
            block.props.inputOverride,
            undefined,
          ),
          conditional: parseJsonProp<Conditional>(block.props.conditional, null),
        });
      if (block.children?.length) walk(block.children);
    }
  };
  walk(document);
  return out;
}

export function evaluateConditional(
  question: FormQuestion,
  answers: Record<string, unknown>,
  questions: FormQuestion[],
): boolean {
  return evaluateConditionalRules(question.conditional, answers, questions);
}

export type FormSubmitResult = {
  pageId: string;
  confirmation: FormSettings;
  discarded?: boolean;
};

export async function submitForm(input: {
  token: string;
  answers: Record<string, unknown>;
  userId?: string | null;
  ip?: string | null;
  turnstileToken?: string | null;
  honeypot?: string | null;
  fillToken?: string | null;
}): Promise<FormSubmitResult> {
  const form = await loadFormByToken(input.token);
  if (!form) throw notFound("Form not found");
  const settings = form.settings;

  const workspaceId = await workspaceOfPage(form.databaseId);
  const workspace = workspaceId ? await getWorkspaceById(workspaceId) : null;
  if (!workspaceId || !workspace || !isUsable(workspace)) throw notFound("Form not found");

  const signedInOnly = !!settings.requireLogin;
  if (signedInOnly && !input.userId) throw badRequest("Please sign in to respond");
  if (signedInOnly) {
    const membership = await getMembership(workspaceId, input.userId!);
    if (membership?.status !== "active" || membership.role === "guest")
      throw forbidden(`This form is only open to members of ${workspace.name}`);
  }
  if (!input.userId && workspace.settingsJson.allowAnonymousForms === false)
    throw forbidden(`${workspace.name} does not accept anonymous form responses`);

  if (settings.accepting === false) throw badRequest("This form is no longer accepting responses");
  if (settings.closesAt && new Date(settings.closesAt).getTime() < Date.now())
    throw badRequest("This form has closed");

  if (!input.userId) {
    const limited = await rateLimit(`form:${form.viewId}:${input.ip ?? "unknown"}`, 10, 60, {
      durable: true,
    });
    if (!limited.ok) throw badRequest("Too many submissions — please wait a minute");
  } else {
    const limited = await rateLimit(`form-user:${form.viewId}:${input.userId}`, 30, 60);
    if (!limited.ok) throw badRequest("Too many submissions — please wait a minute");
  }

  if (settings.honeypot !== false && input.honeypot)
    return { pageId: "", confirmation: settings, discarded: true };

  if (settings.minFillSeconds && settings.minFillSeconds > 0) {
    const elapsed = await fillElapsedMs(env().SESSION_SECRET, form.viewId, input.fillToken);
    if (elapsed === null || elapsed < settings.minFillSeconds * 1000)
      throw badRequest("That was quick — please review your answers and try again");
  }

  if (!input.userId) {
    const secret = env().TURNSTILE_SECRET_KEY;
    if (secret) {
      const ok = await verifyTurnstile(secret, input.turnstileToken ?? "", input.ip ?? undefined);
      if (!ok) throw badRequest("Verification failed — please try again");
    }
  }

  if (settings.responseLimit) {
    if ((await responseCount(form.viewId)) >= settings.responseLimit)
      throw badRequest("This form has reached its response limit");
  }

  const hideSubmitter = signedInOnly && !!settings.anonymousResponses;
  const submitter = hideSubmitter ? null : (input.userId ?? null);

  if (settings.onePerUser && input.userId && !hideSubmitter) {
    const existing = await db().query.formSubmissions.findFirst({
      where: and(
        eq(formSubmissions.formViewId, form.viewId),
        eq(formSubmissions.submittedBy, input.userId),
      ),
    });
    if (existing) throw badRequest("You have already responded to this form");
  }

  const questions = extractQuestions(form.document);
  const sections = splitSections(form.document);
  const reached = questionIdsIn(sections, visitedSections(sections, input.answers, questions));
  const byPropertyId = new Map(form.properties.map((p) => [p.id, p]));
  const values: Record<string, unknown> = {};
  const effective: Record<string, unknown> = {};

  for (const question of questions) {
    const prop = byPropertyId.get(question.propertyId);
    if (!prop) continue;
    if (!reached.has(question.id)) continue;
    if (!evaluateConditional(question, effective, questions)) continue;
    const core = propertyType(prop.type);
    if (!core.formSupported) continue;
    if (!signedInOnly && SIGNED_IN_ONLY_TYPES.has(prop.type)) continue;
    const raw = input.answers[question.propertyId];
    const validated = core.validate(raw ?? core.empty(), prop.config);
    if (!validated.ok) throw badRequest(`${prop.name}: ${validated.error}`);
    const bounded = applyOverride(prop, question.inputOverride, validated.value);
    if (!bounded.ok) throw badRequest(`${prop.name}: ${bounded.error}`);
    if (question.required && core.isEmpty(bounded.value as never, prop.config))
      throw badRequest(`${prop.name} is required`);
    if (prop.type === "files")
      await requireFileAnswers({
        prop,
        override: question.inputOverride,
        ids: bounded.value as string[],
        userId: input.userId ?? null,
        workspaceId,
      });
    values[prop.id] = bounded.value;
    effective[prop.id] = bounded.value;
  }
  await requireLinkedValues(await sessionUserById(input.userId ?? null), form.databaseId, values);

  const hiddenDefaults = settings.hiddenDefaults ?? {};
  await requireDefaultTargets(byPropertyId, hiddenDefaults, workspaceId);
  for (const [propId, value] of Object.entries(hiddenDefaults)) values[propId] = value;
  if (
    settings.submitterPropertyId &&
    submitter &&
    (await activeMemberIds(workspaceId, [submitter])).has(submitter)
  )
    values[settings.submitterPropertyId] = [submitter];

  const titleProp = form.properties.find((p) => p.type === "title");
  const titleValue = titleProp ? values[titleProp.id] : null;
  const title = Array.isArray(titleValue)
    ? titleValue.map((n: any) => n.text ?? "").join("")
    : String(titleValue ?? "");

  const row = await createRow({
    databaseId: form.databaseId,
    values,
    actorId: submitter ?? "system",
    title,
    skipAutomations: false,
  }).catch((error) => {
    if (error instanceof AppError && (error.details as any)?.quota === "pages")
      throw badRequest("This form is not accepting responses right now");
    throw error;
  });

  const ipHash = input.ip && !hideSubmitter ? await hmacHex(env().SESSION_SECRET, input.ip) : null;
  await db().insert(formSubmissions).values({
    id: newId(),
    formViewId: form.viewId,
    pageId: row.id,
    submittedBy: submitter,
    ipHash,
    submittedAt: nowIso(),
  });

  await recordActivity({
    actorId: submitter,
    pageId: row.id,
    databaseId: form.databaseId,
    kind: "form.submitted",
    payload: { formViewId: form.viewId },
  });
  await enqueue({
    type: "notify_form_submission",
    formViewId: form.viewId,
    pageId: row.id,
    submittedBy: submitter,
  });

  return { pageId: row.id, confirmation: settings };
}

async function requireDefaultTargets(
  byPropertyId: Map<string, PropertyDTO>,
  defaults: Record<string, unknown>,
  workspaceId: string,
): Promise<void> {
  for (const [propId, value] of Object.entries(defaults)) {
    const prop = byPropertyId.get(propId);
    if (!prop || !Array.isArray(value) || !value.length) continue;
    const ids = value.filter((v): v is string => typeof v === "string");
    if (prop.type === "person") {
      const active = await activeMemberIds(workspaceId, ids);
      if (ids.some((id) => !active.has(id)))
        throw badRequest(`${prop.name} can only default to members of this workspace`);
      continue;
    }
    if (prop.type !== "relation") continue;
    const target = prop.config?.targetDatabaseId;
    if (!target) throw badRequest(`${prop.name} is not linked to a database`);
    if (!(await inSameWorkspace(prop.databaseId, target)))
      throw badRequest(`${prop.name} can only link to a database in this workspace`);
    await requireRowsOf(target, ids);
  }
}

async function verifyTurnstile(secret: string, token: string, ip?: string): Promise<boolean> {
  if (!token) return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
  });
  if (!res.ok) return false;
  const data = (await res.json()) as { success: boolean };
  return data.success;
}

/**
 * The latest responses, newest first, leaving out rows in Trash. Each carries `preview`: its
 * first answer in question order, so a form that doesn't ask for the title still lists
 * responses by what they say rather than as a column of "Untitled".
 */
export async function formResponses(
  viewId: string,
  databaseId: string,
  questionPropertyIds: string[] = [],
  limit = 200,
) {
  const rows = await all<any>(
    `SELECT s.*, p.title, p.properties_cache_json, u.username, u.global_name, u.avatar_url
     FROM form_submissions s JOIN pages p ON p.id = s.page_id
     LEFT JOIN users u ON u.id = s.submitted_by
     WHERE s.form_view_id = ? AND p.database_id = ? AND p.archived = 0
     ORDER BY s.submitted_at DESC LIMIT ?`,
    [viewId, databaseId, limit],
  );
  return rows.map(({ properties_cache_json, ...row }) => ({
    ...row,
    preview: responsePreview(properties_cache_json, questionPropertyIds),
  }));
}

export function responsePreview(cacheJson: string | null, propertyIds: string[]): string | null {
  let cache: Record<string, unknown> = {};
  try {
    cache = cacheJson ? JSON.parse(cacheJson) : {};
  } catch {}
  for (const id of propertyIds) {
    const value = cache[id];
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    if (text) return text.slice(0, 200);
  }
  return null;
}

async function submittedPageIds(viewId: string, databaseId: string): Promise<string[]> {
  const submissions = await all<{ page_id: string }>(
    `SELECT s.page_id FROM form_submissions s JOIN pages p ON p.id = s.page_id
     WHERE s.form_view_id = ? AND p.database_id = ? AND p.archived = 0
     ORDER BY s.submitted_at`,
    [viewId, databaseId],
  );
  return [...new Set(submissions.map((s) => s.page_id))];
}

export async function formResponsesCsv(
  viewId: string,
  viewer: SessionUser | null,
): Promise<string> {
  const form = await loadForm(viewId);
  const pageIds = await submittedPageIds(viewId, form.databaseId);
  const { loadRows } = await import("./rows");
  const { rowsToCsv } = await import("../../export/csv");
  const order = new Map(pageIds.map((id, i) => [id, i]));
  const rows = (await loadRows(pageIds, form.databaseId)).sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
  const lookup = await lookupContext(
    new Map(rows.map((r) => [r.id, r.values])),
    new Map(form.properties.map((p) => [p.id, p])),
    viewer,
  );
  return rowsToCsv(rows, form.properties, lookup);
}

export async function formSummary(viewId: string) {
  const form = await loadForm(viewId);
  const pageIds = await submittedPageIds(viewId, form.databaseId);
  if (!pageIds.length) return { total: 0, questions: [] };
  const { loadRows } = await import("./rows");
  const rows = await loadRows(pageIds, form.databaseId);
  const questions = extractQuestions(form.document);
  const byPropertyId = new Map(form.properties.map((p) => [p.id, p]));

  return {
    total: rows.length,
    questions: questions.map((q) => {
      const prop = byPropertyId.get(q.propertyId);
      if (!prop) return { propertyId: q.propertyId, type: "unknown", data: [] };
      const core = propertyType(prop.type);
      if (["select", "status", "multi_select", "checkbox"].includes(prop.type)) {
        const counts = new Map<string, number>();
        for (const row of rows) {
          const value = row.values[prop.id];
          const keys = Array.isArray(value) ? value.map(String) : [String(value ?? "")];
          for (const key of keys) {
            const label =
              prop.options?.find((o) => o.id === key)?.name ??
              (prop.type === "checkbox"
                ? key === "true"
                  ? "Checked"
                  : "Unchecked"
                : key || "Empty");
            counts.set(label, (counts.get(label) ?? 0) + 1);
          }
        }
        return {
          propertyId: prop.id,
          name: prop.name,
          type: prop.type,
          data: [...counts].map(([label, count]) => ({ label, count })),
        };
      }
      if (prop.type === "number") {
        const numbers = rows
          .map((r) => (core.toNumber ? core.toNumber(r.values[prop.id], prop.config) : null))
          .filter((n): n is number => n !== null);
        return {
          propertyId: prop.id,
          name: prop.name,
          type: prop.type,
          average: numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null,
          min: numbers.length ? Math.min(...numbers) : null,
          max: numbers.length ? Math.max(...numbers) : null,
          count: numbers.length,
        };
      }
      return {
        propertyId: prop.id,
        name: prop.name,
        type: prop.type,
        samples: rows
          .slice(0, 20)
          .map((r) => core.toText(r.values[prop.id] as any, prop.config, { options: prop.options }))
          .filter(Boolean),
      };
    }),
  };
}

export { forms, formSubmissions, pages };
