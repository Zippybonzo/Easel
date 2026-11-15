import {
  type FormConfig,
  type FormDTO,
  type PublicForm,
  defaultFormConfig,
  toPublicForm,
  validateAnswers,
} from "@/bases/forms";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { env } from "@/server/cf";
import { first, run } from "@/server/db/client";
import { rateLimit } from "@/server/rate-limit";
import { getMembership, getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";
import { dispatchRun } from "./automations/dispatch";
import { listAutomations } from "./automations/store";
import { emitWrite } from "./events";
import { createRecords } from "./records";
import { type OpenBase, getBaseById, openBase } from "./registry";
import { fieldsOf } from "./schema";
import { requireTable } from "./structure";

type Row = {
  id: string;
  table_id: string;
  name: string;
  config: string;
  token: string;
  created_at: string;
  updated_at: string;
};

const toDTO = (r: Row): FormDTO => ({
  id: r.id,
  tableId: r.table_id,
  name: r.name,
  config: JSON.parse(r.config),
  token: r.token,
  url: `${env().APP_URL}/bf/${r.token}`,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function listForms(open: OpenBase): Promise<FormDTO[]> {
  return (
    await open.store.all<Row>(`SELECT * FROM ${open.store.table("_forms")} ORDER BY created_at`)
  ).map(toDTO);
}

export async function getForm(open: OpenBase, id: string): Promise<FormDTO> {
  const row = await open.store.first<Row>(
    `SELECT * FROM ${open.store.table("_forms")} WHERE id = ?`,
    [id],
  );
  if (!row) throw notFound("Form not found");
  return toDTO(row);
}

export async function createForm(open: OpenBase, tableId: string, name?: string): Promise<FormDTO> {
  const table = requireTable(open, tableId);
  const id = newId();
  const token = `bf_${shortToken(16)}`;
  const config = defaultFormConfig(table.name, fieldsOf(open.schema, tableId));
  // A record without its name is rarely what anyone wants, so the name starts out required.
  for (const q of config.fields) if (q.fieldId === table.primaryFieldId) q.required = true;
  const now = nowIso();
  await open.store.run(
    `INSERT INTO ${open.store.table("_forms")} (id, table_id, name, config, token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, tableId, name?.trim() || `${table.name} form`, JSON.stringify(config), token, now, now],
  );
  await run(
    "INSERT INTO base_tokens (token, kind, workspace_id, base_id, target_id, created_at) VALUES (?, 'form', ?, ?, ?, ?)",
    [token, open.base.workspaceId, open.base.id, id, now],
  );
  return getForm(open, id);
}

export async function updateForm(
  open: OpenBase,
  id: string,
  patch: { name?: string; config?: FormConfig },
): Promise<FormDTO> {
  const form = await getForm(open, id);
  if (patch.config) {
    const fields = new Set(fieldsOf(open.schema, form.tableId).map((f) => f.id));
    patch.config.fields = patch.config.fields.filter((q) => fields.has(q.fieldId)).slice(0, 100);
    if (patch.config.redirectUrl) {
      try {
        const u = new URL(patch.config.redirectUrl);
        if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      } catch {
        throw badRequest("The redirect must be a web address");
      }
    }
  }
  await open.store.run(
    `UPDATE ${open.store.table("_forms")} SET name = ?, config = ?, updated_at = ? WHERE id = ?`,
    [patch.name?.trim() || form.name, JSON.stringify(patch.config ?? form.config), nowIso(), id],
  );
  return getForm(open, id);
}

export async function deleteForm(open: OpenBase, id: string): Promise<void> {
  const form = await getForm(open, id);
  await open.store.run(`DELETE FROM ${open.store.table("_forms")} WHERE id = ?`, [id]);
  await run("DELETE FROM base_tokens WHERE token = ? AND workspace_id = ?", [
    form.token,
    open.base.workspaceId,
  ]);
}

export type PublicFormAccess =
  | { state: "missing" }
  | { state: "closed"; title: string }
  | { state: "signin"; title: string }
  | { state: "members_only"; title: string; workspaceName: string }
  | {
      state: "open";
      form: PublicForm;
      workspaceName: string;
      open: OpenBase;
      formId: string;
      tableId: string;
    };

export async function resolveBaseForm(
  token: string,
  userId: string | null,
): Promise<PublicFormAccess> {
  if (!/^bf_[0-9a-f]{32}$/.test(token)) return { state: "missing" };
  const row = await first<{ base_id: string; target_id: string; workspace_id: string }>(
    "SELECT base_id, target_id, workspace_id FROM base_tokens WHERE token = ? AND kind = 'form'",
    [token],
  );
  if (!row) return { state: "missing" };
  const base = await getBaseById(row.base_id);
  const ws = base ? await getWorkspaceById(base.workspaceId) : null;
  if (!base || base.deletedAt || base.workspaceId !== row.workspace_id || !ws || !isUsable(ws))
    return { state: "missing" };
  const open = await openBase(base, "read", userId);
  let form: FormDTO;
  try {
    form = await getForm(open, row.target_id);
  } catch {
    return { state: "missing" };
  }
  if (!open.schema.tables.some((t) => t.id === form.tableId)) return { state: "missing" };
  const title = form.config.title || form.name;
  if (!form.config.accepting) return { state: "closed", title };
  if (form.config.requireLogin) {
    if (!userId) return { state: "signin", title };
    const membership = await getMembership(base.workspaceId, userId);
    if (membership?.status !== "active" || membership.role === "guest")
      return { state: "members_only", title, workspaceName: ws.name };
  }
  return {
    state: "open",
    form: toPublicForm(form.config, fieldsOf(open.schema, form.tableId)),
    workspaceName: ws.name,
    open,
    formId: form.id,
    tableId: form.tableId,
  };
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  ip?: string | null,
): Promise<boolean> {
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
  return ((await res.json()) as { success: boolean }).success;
}

export async function submitBaseForm(input: {
  token: string;
  answers: Record<string, unknown>;
  userId: string | null;
  ip: string | null;
  turnstileToken?: string | null;
  honeypot?: string | null;
}): Promise<{
  recordId: number | null;
  errors?: Record<string, string>;
  thankYou?: string;
  redirectUrl?: string | null;
}> {
  const access = await resolveBaseForm(input.token, input.userId);
  if (access.state === "missing") throw notFound("Form not found");
  if (access.state === "closed") throw badRequest("This form is no longer accepting responses");
  if (access.state === "signin") throw badRequest("Please sign in to respond");
  if (access.state === "members_only")
    throw forbidden(`This form is only open to members of ${access.workspaceName}`);
  const limited = input.userId
    ? await rateLimit(`bform-user:${access.formId}:${input.userId}`, 30, 60)
    : await rateLimit(`bform:${access.formId}:${input.ip ?? "unknown"}`, 10, 60, { durable: true });
  if (!limited.ok) throw badRequest("Too many submissions — please wait a minute");
  if (input.honeypot) return { recordId: null, thankYou: access.form.thankYou };
  if (!input.userId) {
    const secret = env().TURNSTILE_SECRET_KEY;
    if (secret && !(await verifyTurnstile(secret, input.turnstileToken ?? "", input.ip)))
      throw badRequest("Verification failed — please try again");
  }
  const { open, tableId, formId } = access;
  open.userId = input.userId;
  const result = await createFromForm(open, {
    formId,
    tableId,
    form: access.form,
    answers: input.answers ?? {},
    userId: input.userId,
  });
  if (result.errors) return { recordId: null, errors: result.errors };
  return {
    recordId: result.recordId,
    thankYou: access.form.thankYou,
    redirectUrl: access.form.redirectUrl,
  };
}

/**
 * The write behind every form submission, from the public form page or a form inside an app:
 * answers are validated against the form as given (hidden questions dropped, required ones
 * present, each value fitting its field), the record is created, and the base's automations
 * hear about it, both "record created" and "form submitted".
 */
export async function createFromForm(
  open: OpenBase,
  input: {
    formId: string;
    tableId: string;
    form: PublicForm;
    answers: Record<string, unknown>;
    userId: string | null;
  },
): Promise<{ recordId: number | null; errors?: Record<string, string> }> {
  const { formId, tableId } = input;
  const fields = fieldsOf(open.schema, tableId);
  const { cells, errors } = validateAnswers(input.form, fields, input.answers ?? {});
  if (Object.keys(errors).length) return { recordId: null, errors };
  const [recordId] = await createRecords(open, tableId, [cells], { actorId: input.userId });
  await emitWrite(open, { tableId, kind: "created", ids: [recordId!] });
  for (const row of await listAutomations(open)) {
    if (!row.enabled) continue;
    const trigger = JSON.parse(row.trigger) as { type: string; formId?: string };
    if (trigger.type === "form_submitted" && trigger.formId === formId)
      await dispatchRun({
        baseId: open.base.id,
        automationId: row.id,
        trigger: { kind: "form", formId, tableId, recordId: recordId! },
        depth: 0,
      });
  }
  return { recordId: recordId! };
}

/** The first form that writes to a table, made on the spot when there is none. */
export async function ensureForm(open: OpenBase, tableId: string): Promise<FormDTO> {
  const existing = (await listForms(open)).find((f) => f.tableId === tableId);
  return existing ?? createForm(open, tableId);
}

export { openBase };
