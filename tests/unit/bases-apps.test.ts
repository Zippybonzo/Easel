import { buildStarter } from "@/bases/app-starters";
import { type PublicApp, describePages, safeUrl } from "@/bases/apps";
import { PAGE_RECORD } from "@/bases/interfaces";
import type { InterfaceElement, InterfaceLayout } from "@/bases/interfaces";
import {
  createApp,
  getApp,
  listApps,
  publishApp,
  unpublishApp,
  updateApp,
} from "@/server/bases/apps";
import { createAutomation } from "@/server/bases/automations/store";
import { createForm, getForm, updateForm } from "@/server/bases/forms";
import { createInterface, listInterfaces, updateInterface } from "@/server/bases/interfaces";
import { createRecords, getRecords, queryRecords } from "@/server/bases/records";
import { type OpenBase, createBaseRecord, getBaseById, openBase } from "@/server/bases/registry";
import { createField, createTable, createView, updateView } from "@/server/bases/structure";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser } from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const boot = await import("@app/api/apps/[token]/route");
const pubQuery = await import("@app/api/apps/[token]/elements/[elementId]/query/route");
const pubSubmit = await import("@app/api/apps/[token]/elements/[elementId]/submit/route");
const pubUpdate = await import("@app/api/apps/[token]/elements/[elementId]/update/route");
const pubAction = await import("@app/api/apps/[token]/elements/[elementId]/action/route");
const draftQuery = await import(
  "@app/api/bases/[baseId]/apps/[appId]/elements/[elementId]/query/route"
);
const draftUpdate = await import(
  "@app/api/bases/[baseId]/apps/[appId]/elements/[elementId]/update/route"
);
const appsRoute = await import("@app/api/bases/[baseId]/apps/route");
const publishRoute = await import("@app/api/bases/[baseId]/apps/[appId]/publish/route");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;
let open: OpenBase;
let tableId: string;
let f: Record<"name" | "status" | "amount" | "secret" | "owner" | "email", string>;
let opt: Record<"fresh" | "approved" | "done", string>;
let viewId: string;
let formId: string;
let appId: string;
let token: string;
let pages: { browse: string; record: string };
let rec: { laptop: number; chair: number; desk: number };

/** Element ids are fixed so tests can name them. */
const EL = {
  filter: "el-filter",
  list: "el-list",
  number: "el-number",
  chart: "el-chart",
  form: "el-form",
  formButton: "el-form-button",
  detail: "el-detail",
  approve: "el-approve",
  remove: "el-delete",
  run: "el-run",
};

const el = (
  id: string,
  type: InterfaceElement["type"],
  config: InterfaceElement["config"],
): InterfaceElement => ({ id, type, x: 0, y: 0, w: 6, h: 4, config });

/** Who the next request comes from: a user id or nobody, and an address. */
function as(userId: string | null, ip = "203.0.113.7") {
  setRequestHeaders({
    ...(userId ? { "x-easel-test-user": userId } : {}),
    "x-forwarded-for": ip,
  });
  localClear();
}

const post = (handler: any, elementId: string, body: unknown = {}) =>
  call(handler.POST, { method: "POST", params: { token, elementId }, body });
const query = (elementId: string, body: unknown = {}) => post(pubQuery, elementId, body);

async function settings(patch: Parameters<typeof updateApp>[2]["settings"]) {
  await updateApp(open, appId, { settings: patch });
}

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await read();
    if (done(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  return read();
}

const cellOf = async (id: number, fieldId: string) =>
  (await getRecords(open, tableId, [id]))[0]?.cells[fieldId];

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "user-olivia", "owner");
  await seedUser(env, "user-mia");
  await seedUser(env, "user-kit");
  await seedUser(env, "user-gus", "guest");
  await seedUser(env, "user-otto", "member", { workspaceId: null });
  await env.DB.prepare(
    "UPDATE users SET global_name = 'Mia Example', email = 'mia@example.com' WHERE id = 'user-mia'",
  ).run();
  const base = await createBaseRecord({
    workspaceId: "ws-default",
    name: "Purchasing",
    createdBy: "user-olivia",
    parentType: "workspace_private",
    parentId: null,
  });
  open = await openBase(base, "manage", "user-olivia");
  const t = await createTable(open, { name: "Requests" });
  tableId = t.tableId;
  const status = await createField(open, tableId, {
    name: "Status",
    type: "single_select",
    config: {
      options: [
        { id: "fresh", name: "New", color: "blue" },
        { id: "approved", name: "Approved", color: "green" },
        { id: "done", name: "Done", color: "gray" },
      ],
    },
  });
  opt = { fresh: "fresh", approved: "approved", done: "done" };
  const amount = await createField(open, tableId, { name: "Amount", type: "number" });
  const secret = await createField(open, tableId, { name: "Internal notes", type: "text" });
  const owner = await createField(open, tableId, {
    name: "Owner",
    type: "user",
    config: { multiple: true },
  });
  const email = await createField(open, tableId, { name: "Email", type: "email" });
  f = {
    name: t.primaryFieldId,
    status: status.id,
    amount: amount.id,
    secret: secret.id,
    owner: owner.id,
    email: email.id,
  };
  const [laptop] = await createRecords(
    open,
    tableId,
    [
      {
        [f.name]: "Laptop",
        [f.status]: opt.fresh,
        [f.amount]: 10,
        [f.secret]: "alpha-secret",
        [f.owner]: ["user-mia"],
      },
    ],
    { actorId: "user-mia" },
  );
  const [chair] = await createRecords(
    open,
    tableId,
    [{ [f.name]: "Chair", [f.status]: opt.approved, [f.amount]: 20, [f.secret]: "bravo-secret" }],
    { actorId: "user-kit" },
  );
  const [desk] = await createRecords(
    open,
    tableId,
    [{ [f.name]: "Desk", [f.status]: opt.done, [f.amount]: 30, [f.secret]: "charlie-secret" }],
    { actorId: "user-olivia" },
  );
  rec = { laptop: laptop!, chair: chair!, desk: desk! };
  const view = await createView(open, tableId, {
    name: "Open requests",
    type: "grid",
    config: {
      filter: { op: "and", conditions: [{ fieldId: f.status, operator: "is_not", value: "done" }] },
    },
  });
  viewId = view.id;
  const form = await createForm(open, tableId);
  formId = form.id;
  await updateForm(open, formId, {
    config: {
      ...form.config,
      fields: [{ fieldId: f.name, required: true }, { fieldId: f.amount }, { fieldId: f.email }],
    },
  });

  const created = await createApp(open, { name: "Purchasing desk" });
  appId = created.app.id;
  token = created.app.token;
  const home = created.pages[0]!;
  const recordPage = await createInterface(
    open,
    "Request",
    {
      recordTableId: tableId,
      elements: [
        el(EL.detail, "detail", {
          sourceElementId: PAGE_RECORD,
          fieldIds: [f.status, f.amount],
          editableFieldIds: [f.status],
        }),
        el(EL.approve, "button", {
          action: "update",
          sourceElementId: PAGE_RECORD,
          values: { [f.status]: opt.approved },
          label: "Approve",
        }),
        el(EL.remove, "button", { action: "delete", sourceElementId: PAGE_RECORD }),
      ],
    },
    { appId },
  );
  const browse: InterfaceLayout = {
    elements: [
      el(EL.filter, "filter", { tableId, filterFieldId: f.status }),
      el(EL.list, "list", {
        tableId,
        viewId,
        fieldIds: [f.status, f.amount, f.owner],
        open: "panel",
        targetPageId: recordPage.id,
      }),
      el(EL.number, "number", { tableId, viewId, fn: "sum", valueFieldId: f.amount }),
      el(EL.chart, "chart", { tableId, viewId, groupFieldId: f.owner }),
      el(EL.form, "form", { formId }),
      el(EL.formButton, "button", { action: "form", formId }),
    ],
  };
  await updateInterface(open, home.id, { name: "Browse", layout: browse });
  pages = { browse: home.id, record: recordPage.id };
  await updateApp(open, appId, { settings: { access: "link", permission: "edit" } });
  await publishApp(open, appId);
  as(null);
});

describe("publishing", () => {
  it("serves nothing before an app is published or after it is taken down", async () => {
    await unpublishApp(open, appId);
    expect((await call(boot.GET, { params: { token } })).status).toBe(404);
    expect((await query(EL.list)).status).toBe(404);
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "x" } })).status).toBe(404);
    await publishApp(open, appId);
    expect((await query(EL.list)).status).toBe(200);
    for (const bad of ["ba_nope", `ba_${"0".repeat(32)}`, token.replace("ba_", "bf_")])
      expect((await call(boot.GET, { params: { token: bad } })).status).toBe(404);
  });

  it("keeps serving the published copy while pages, forms and views change", async () => {
    const before = await query(EL.list);
    expect(before.body.records.map((r: any) => r.cells[f.name])).toEqual(["Laptop", "Chair"]);
    expect((await getApp(open, appId)).dirty).toBe(false);

    // The builder shows the hidden field, drops the view's filter and asks for it on the form.
    const all = await listInterfaces(open, appId);
    const browse = all.find((p) => p.id === pages.browse)!;
    await updateInterface(open, browse.id, {
      layout: {
        elements: browse.layout.elements.map((e) =>
          e.id === EL.list ? { ...e, config: { ...e.config, fieldIds: [f.secret] } } : e,
        ),
      },
    });
    await updateView(open, viewId, { config: { filter: null } });
    const form = await getForm(open, formId);
    await updateForm(open, formId, {
      config: { ...form.config, fields: [...form.config.fields, { fieldId: f.secret }] },
    });
    expect((await getApp(open, appId)).dirty).toBe(true);

    as(null);
    const still = await query(EL.list);
    expect(still.body).toEqual(before.body);
    const shell = (await call(boot.GET, { params: { token } })).body.app as PublicApp;
    expect(JSON.stringify(shell)).not.toContain("Internal notes");
    const sneaky = await post(pubSubmit, EL.form, {
      answers: { [f.name]: "Lamp", [f.secret]: "written by a visitor" },
    });
    expect(sneaky.status).toBe(201);
    const lamp = (await queryRecords(open, { tableId, search: "Lamp", limit: 5 })).records[0]!;
    expect(lamp.cells[f.secret] ?? null).toBeNull();

    await publishApp(open, appId);
    expect((await getApp(open, appId)).dirty).toBe(false);
    as(null);
    const after = await query(EL.list);
    expect(after.body.total).toBe(4);
    expect(Object.keys(after.body.records[0].cells).sort()).toEqual([f.name, f.secret].sort());
  });

  it("does not show a field added after publishing until the app is published again", async () => {
    // A list with automatic columns and a detail showing "every field".
    const all = await listInterfaces(open, appId);
    for (const p of all)
      await updateInterface(open, p.id, {
        layout: {
          ...p.layout,
          elements: p.layout.elements.map((e) =>
            e.id === EL.list || e.id === EL.detail
              ? { ...e, config: { ...e.config, fieldIds: [] } }
              : e,
          ),
        },
      });
    await publishApp(open, appId);
    const added = await createField(open, tableId, {
      name: "Salary band",
      type: "single_select",
      config: { options: [{ id: "a", name: "Band A", color: "red" }] },
    });
    as(null);
    const list = await query(EL.list);
    const detail = await query(EL.detail, { recordId: rec.laptop });
    for (const res of [list, detail]) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(added.id);
    }
    expect(Object.keys(detail.body.record.cells)).toContain(f.secret);
    const shell = JSON.stringify((await call(boot.GET, { params: { token } })).body);
    expect(shell).not.toContain("Salary band");
    const reopened = await openBase((await getBaseById(open.base.id))!, "manage", "user-olivia");
    expect((await getApp(reopened, appId)).dirty).toBe(true);
    await publishApp(reopened, appId);
    as(null);
    expect(JSON.stringify((await query(EL.detail, { recordId: rec.laptop })).body)).toContain(
      added.id,
    );
  });

  it("only lets people who manage the base create and publish apps", async () => {
    as("user-kit");
    const params = { baseId: open.base.id, appId };
    expect((await call(appsRoute.GET, { params })).status).toBe(404);
    expect((await call(publishRoute.POST, { method: "POST", params })).status).toBe(404);
    expect((await call(publishRoute.DELETE, { method: "DELETE", params })).status).toBe(404);
    expect(
      (await call(appsRoute.POST, { params, body: { starter: { kind: "blank" } } })).status,
    ).toBe(404);
    expect(
      (await call(draftQuery.POST, { params: { ...params, elementId: EL.list }, body: {} })).status,
    ).toBe(404);
    as("user-olivia");
    expect((await call(appsRoute.GET, { params })).body.apps).toHaveLength(1);
    const draft = await call(draftQuery.POST, {
      params: { ...params, elementId: EL.list },
      body: {},
    });
    expect(draft.status).toBe(200);
    expect(draft.body.total).toBe(2);
  });
});

describe("what a visitor can read", () => {
  it("returns only the fields an element shows, with people as names", async () => {
    const res = await query(EL.list);
    expect(res.status).toBe(200);
    const laptop = res.body.records.find((r: any) => r.id === rec.laptop);
    expect(Object.keys(laptop.cells).sort()).toEqual([f.name, f.status, f.amount, f.owner].sort());
    expect(laptop.cells[f.owner]).toEqual(["Mia Example"]);
    expect(Object.keys(laptop).sort()).toEqual(["cells", "id"]);
    const text = JSON.stringify(res.body);
    for (const leak of ["alpha-secret", "user-mia", "mia@example.com", "createdBy", f.secret])
      expect(text).not.toContain(leak);

    const chart = await query(EL.chart);
    expect(chart.body.points.map((p: any) => p.key)).toContain("Mia Example");
    expect(JSON.stringify(chart.body)).not.toContain("user-mia");
    expect((await query(EL.number)).body.points[0].value).toBe(30);

    const shell = JSON.stringify((await call(boot.GET, { params: { token } })).body);
    for (const leak of ["Internal notes", "user-mia", "mia@example.com", viewId, formId])
      expect(shell).not.toContain(leak);
  });

  it("refuses anything in a request that would widen a read", async () => {
    for (const extra of [
      { fieldIds: [f.secret] },
      { filter: { op: "and", conditions: [] } },
      { extraFilter: null },
      { tableId },
      { viewId: null },
      { limit: 500 },
      { ids: [rec.desk] },
      { sort: { fieldId: f.secret, dir: "asc", table: tableId } },
    ])
      expect((await query(EL.list, extra)).status).toBe(400);
    expect((await query("el-missing")).status).toBe(404);
    expect((await query("../../etc")).status).toBe(404);
    expect((await query(EL.filter)).status).toBe(400);
  });

  it("searches and sorts only by what is on screen", async () => {
    expect((await query(EL.list, { search: "laptop" })).body.total).toBe(1);
    expect((await query(EL.list, { search: "alpha" })).body.total).toBe(0);
    expect((await query(EL.list, { search: "secret" })).body.total).toBe(0);
    const byAmount = await query(EL.list, { sort: { fieldId: f.amount, dir: "desc" } });
    expect(byAmount.body.records.map((r: any) => r.cells[f.name])).toEqual(["Chair", "Laptop"]);
    // A hidden field is not a sort key: the order stays the list's own.
    const bySecret = await query(EL.list, { sort: { fieldId: f.secret, dir: "desc" } });
    expect(bySecret.body.records.map((r: any) => r.cells[f.name])).toEqual(["Laptop", "Chair"]);
  });

  it("lets filter controls narrow a list and nothing else", async () => {
    const narrowed = await query(EL.list, { controls: { [EL.filter]: opt.approved } });
    expect(narrowed.body.records.map((r: any) => r.cells[f.name])).toEqual(["Chair"]);
    // The view's filter still applies: asking for Done finds nothing rather than the Desk.
    expect((await query(EL.list, { controls: { [EL.filter]: opt.done } })).body.total).toBe(0);
    // Controls that are not on the page, or not filter elements, are ignored.
    for (const controls of [
      { "el-unknown": opt.done },
      { [EL.list]: opt.done },
      { [f.secret]: "alpha" },
      { [EL.filter]: { fieldId: f.secret, operator: "contains", value: "alpha" } },
    ])
      expect((await query(EL.list, { controls })).body.total).toBe(2);
  });

  it("serves an attachment only through an element that shows it, for a record it shows", async () => {
    const files = await createField(open, tableId, { name: "Quote", type: "attachment" });
    const hidden = await createField(open, tableId, { name: "Contract", type: "attachment" });
    const ids = { quote: "01ARZ3NDEKTSV4RRFFQ69G5FA1", contract: "01ARZ3NDEKTSV4RRFFQ69G5FA2" };
    for (const [n, id] of Object.entries(ids)) {
      await env.DB.prepare(
        "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, created_at, updated_at) VALUES (?, ?, ?, 'application/pdf', 3, 'h', 'user-olivia', 'ready', 'ws-default', '2026', '2026')",
      )
        .bind(id, `ws/ws-default/${id}`, `${n}.pdf`)
        .run();
      env.objects.set(`ws/ws-default/${id}`, new TextEncoder().encode("pdf"));
    }
    const file = (id: string, name: string) => [{ id, name, mime: "application/pdf", size: 3 }];
    const { updateRecords } = await import("@/server/bases/records");
    for (const id of [rec.laptop, rec.desk])
      await updateRecords(
        open,
        tableId,
        [
          {
            id,
            cells: {
              [files.id]: file(ids.quote, "quote.pdf"),
              [hidden.id]: file(ids.contract, "contract.pdf"),
            },
          },
        ],
        { actorId: "user-olivia" },
      );
    const all = await listInterfaces(open, appId);
    for (const p of all)
      await updateInterface(open, p.id, {
        layout: {
          ...p.layout,
          elements: p.layout.elements.map((e) =>
            e.id === EL.detail
              ? { ...e, config: { ...e.config, fieldIds: [f.status, files.id] } }
              : e,
          ),
        },
      });
    await publishApp(open, appId);
    as(null);
    const fileRoute = await import(
      "@app/api/apps/[token]/elements/[elementId]/files/[fileId]/route"
    );
    const get = (elementId: string, fileId: string, r: number | string) =>
      call(fileRoute.GET, { params: { token, elementId, fileId }, path: `/?r=${r}` });
    const shown = await query(EL.detail, { recordId: rec.laptop });
    expect(shown.body.record.cells[files.id]).toEqual([
      { id: ids.quote, name: "quote.pdf", mime: "application/pdf", size: 3 },
    ]);
    expect(JSON.stringify(shown.body)).not.toContain(ids.contract);
    expect((await get(EL.detail, ids.quote, rec.laptop)).status).toBeLessThan(400);
    // Not a field the element shows; not a record its list shows; not an element with files.
    expect((await get(EL.detail, ids.contract, rec.laptop)).status).toBe(404);
    expect((await get(EL.detail, ids.quote, rec.desk)).status).toBe(404);
    expect((await get(EL.list, ids.quote, rec.laptop)).status).toBe(404);
    expect((await get(EL.number, ids.quote, rec.laptop)).status).toBe(404);
    expect((await get(EL.detail, ids.quote, "x")).status).toBe(404);
    expect((await get(EL.detail, "nope", rec.laptop)).status).toBe(404);
  });

  it("holds a record id to the lists that can show the record", async () => {
    const ok = await query(EL.detail, { recordId: rec.laptop });
    expect(ok.status).toBe(200);
    expect(Object.keys(ok.body.record.cells).sort()).toEqual([f.name, f.status, f.amount].sort());
    // The Desk is Done, which the list's view filters out, so it cannot be opened either.
    expect((await query(EL.detail, { recordId: rec.desk })).status).toBe(404);
    expect((await query(EL.detail, { recordId: 99999 })).status).toBe(404);
    expect((await query(EL.detail, { recordId: -1 })).status).toBe(400);
    expect(
      (await post(pubUpdate, EL.detail, { recordId: rec.desk, cells: { [f.status]: opt.fresh } }))
        .status,
    ).toBe(404);
    expect((await post(pubAction, EL.approve, { recordId: rec.desk })).status).toBe(404);
    expect((await post(pubAction, EL.remove, { recordId: rec.desk })).status).toBe(404);
    expect(await cellOf(rec.desk, f.status)).toBe(opt.done);
  });
});

describe("what a visitor can write", () => {
  it("only writes fields the element marks editable", async () => {
    const update = (cells: Record<string, unknown>, recordId = rec.laptop) =>
      post(pubUpdate, EL.detail, { recordId, cells });
    expect((await update({ [f.amount]: 999 })).status).toBe(403);
    expect((await update({ [f.secret]: "overwritten" })).status).toBe(403);
    expect((await update({ [f.status]: opt.approved, [f.secret]: "x" })).status).toBe(403);
    expect((await update({ [f.status]: "no-such-option" })).status).toBe(400);
    expect((await update({})).status).toBe(400);
    expect(await cellOf(rec.laptop, f.amount)).toBe(10);
    expect(await cellOf(rec.laptop, f.secret)).toBe("alpha-secret");
    const ok = await update({ [f.status]: opt.approved });
    expect(ok.status).toBe(200);
    expect(ok.body.record.cells[f.status]).toBe(opt.approved);
    expect(JSON.stringify(ok.body)).not.toContain("alpha-secret");
    expect(await cellOf(rec.laptop, f.status)).toBe(opt.approved);
    // Lists and other elements are not a way in.
    expect(
      (await post(pubUpdate, EL.list, { recordId: rec.laptop, cells: { [f.status]: opt.done } }))
        .status,
    ).toBe(400);
    expect(
      (await post(pubUpdate, EL.detail, { recordId: rec.laptop, cells: {}, tableId })).status,
    ).toBe(400);
  });

  it("presses only the actions the snapshot holds, with the values it holds", async () => {
    expect(
      (await post(pubAction, EL.approve, { recordId: rec.laptop, values: { [f.amount]: 1 } }))
        .status,
    ).toBe(400);
    expect((await post(pubAction, EL.approve, {})).status).toBe(404);
    expect((await post(pubAction, EL.list, { recordId: rec.laptop })).status).toBe(400);
    expect((await post(pubAction, EL.formButton, {})).status).toBe(400);
    const pressed = await post(pubAction, EL.approve, { recordId: rec.laptop });
    expect(pressed.status).toBe(200);
    expect(await cellOf(rec.laptop, f.status)).toBe(opt.approved);
    expect(await cellOf(rec.laptop, f.amount)).toBe(10);
    const removed = await post(pubAction, EL.remove, { recordId: rec.chair });
    expect(removed.body).toEqual({ ok: true, deleted: true });
    expect(await getRecords(open, tableId, [rec.chair])).toHaveLength(0);
  });

  it("creates records through the form as published, validated like any form", async () => {
    const empty = await post(pubSubmit, EL.form, { answers: {} });
    expect(empty.status).toBe(422);
    expect(empty.body.error.details.errors._form).toBeTruthy();
    const missing = await post(pubSubmit, EL.form, { answers: { [f.amount]: 5 } });
    expect(missing.status).toBe(422);
    expect(missing.body.error.details.errors[f.name]).toBeTruthy();
    const bad = await post(pubSubmit, EL.form, {
      answers: { [f.name]: "Lamp", [f.email]: "not-an-email" },
    });
    expect(bad.status).toBe(422);
    const ok = await post(pubSubmit, EL.formButton, {
      answers: { [f.name]: "Lamp", [f.amount]: 7, [f.status]: opt.done, [f.owner]: ["user-kit"] },
    });
    expect(ok.status).toBe(201);
    const lamp = (await queryRecords(open, { tableId, search: "Lamp", limit: 5 })).records[0]!;
    expect(lamp.cells[f.amount]).toBe(7);
    // Fields the form does not ask for are dropped, whatever the request says.
    expect(lamp.cells[f.status] ?? null).toBeNull();
    expect(lamp.cells[f.owner] ?? []).toEqual([]);
    expect((await post(pubSubmit, EL.list, { answers: { [f.name]: "x" } })).status).toBe(404);
    expect(
      (await post(pubSubmit, EL.form, { answers: { [f.name]: "x" }, formId: "other" })).status,
    ).toBe(400);
  });

  it("follows the app's permission level", async () => {
    const attempts = async () => ({
      submit: (await post(pubSubmit, EL.form, { answers: { [f.name]: "Lamp" } })).status,
      update: (
        await post(pubUpdate, EL.detail, {
          recordId: rec.laptop,
          cells: { [f.status]: opt.approved },
        })
      ).status,
      approve: (await post(pubAction, EL.approve, { recordId: rec.laptop })).status,
      remove: (await post(pubAction, EL.remove, { recordId: rec.chair })).status,
      read: (await query(EL.list)).status,
    });
    await settings({ permission: "view" });
    as(null, "203.0.113.20");
    expect(await attempts()).toEqual({
      submit: 403,
      update: 403,
      approve: 403,
      remove: 403,
      read: 200,
    });
    await settings({ permission: "submit" });
    as(null, "203.0.113.21");
    expect(await attempts()).toEqual({
      submit: 201,
      update: 403,
      approve: 403,
      remove: 403,
      read: 200,
    });
    expect(await cellOf(rec.laptop, f.status)).toBe(opt.fresh);
    expect(await getRecords(open, tableId, [rec.chair])).toHaveLength(1);
    const shell = (await call(boot.GET, { params: { token } })).body.app as PublicApp;
    expect(shell.can).toEqual({ submit: true, edit: false });
  });

  it("takes no anonymous writes when the workspace has turned them off", async () => {
    await env.DB.prepare(
      "UPDATE workspace SET settings_json = json_set(settings_json, '$.allowAnonymousForms', json('false')) WHERE id = 'ws-default'",
    ).run();
    as(null);
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "Lamp" } })).status).toBe(403);
    expect((await query(EL.list)).status).toBe(200);
    as("user-mia");
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "Lamp" } })).status).toBe(201);
  });

  it("limits anonymous writes per address and swallows honeypot submissions", async () => {
    as(null, "198.51.100.9");
    const trap = await post(pubSubmit, EL.form, {
      answers: { [f.name]: "Spam" },
      website: "http://spam.example",
    });
    expect(trap.status).toBe(200);
    expect((await queryRecords(open, { tableId, search: "Spam", limit: 5 })).total).toBe(0);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push(
        (await post(pubSubmit, EL.form, { answers: { [f.name]: `Item ${i}` } })).status,
      );
    expect(statuses.filter((s) => s === 201)).toHaveLength(9);
    expect(statuses.slice(-2)).toEqual([429, 429]);
    // Another address, and a signed-in person, have their own budget.
    as(null, "198.51.100.10");
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "Other" } })).status).toBe(201);
  });
});

describe("who can open an app", () => {
  const openAs = async (userId: string | null) => {
    as(userId);
    return {
      shell: (await call(boot.GET, { params: { token } })).status,
      read: (await query(EL.list)).status,
    };
  };

  it("checks the access setting on every request", async () => {
    expect(await openAs(null)).toEqual({ shell: 200, read: 200 });
    await settings({ access: "signed_in" });
    expect(await openAs(null)).toEqual({ shell: 401, read: 401 });
    expect(await openAs("user-otto")).toEqual({ shell: 200, read: 200 });
    await settings({ access: "members" });
    expect(await openAs(null)).toEqual({ shell: 401, read: 401 });
    expect(await openAs("user-otto")).toEqual({ shell: 403, read: 403 });
    expect(await openAs("user-gus")).toEqual({ shell: 403, read: 403 });
    // Kit cannot open the base itself; the app is what gives them these records.
    expect(await openAs("user-kit")).toEqual({ shell: 200, read: 200 });
    as("user-kit");
    expect(
      (
        await post(pubUpdate, EL.detail, {
          recordId: rec.laptop,
          cells: { [f.status]: opt.approved },
        })
      ).status,
    ).toBe(200);
  });

  it("shows each person only the records they created", async () => {
    await settings({ rowScope: "own" });
    expect(await openAs(null)).toEqual({ shell: 401, read: 401 });
    as("user-mia");
    const mine = await query(EL.list);
    expect(mine.body.records.map((r: any) => r.cells[f.name])).toEqual(["Laptop"]);
    expect((await query(EL.number)).body.points[0].value).toBe(10);
    expect((await query(EL.detail, { recordId: rec.laptop })).status).toBe(200);
    expect((await query(EL.detail, { recordId: rec.chair })).status).toBe(404);
    expect(
      (await post(pubUpdate, EL.detail, { recordId: rec.chair, cells: { [f.status]: opt.fresh } }))
        .status,
    ).toBe(404);
    expect((await post(pubAction, EL.remove, { recordId: rec.chair })).status).toBe(404);
    expect(await cellOf(rec.chair, f.status)).toBe(opt.approved);
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "Monitor" } })).status).toBe(201);
    expect((await query(EL.list)).body.total).toBe(2);
    as("user-otto");
    expect((await query(EL.list)).body.total).toBe(0);
  });

  it("closes with its base", async () => {
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = ?").bind(open.base.id).run();
    as(null);
    expect((await call(boot.GET, { params: { token } })).status).toBe(404);
    expect((await query(EL.list)).status).toBe(404);
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "x" } })).status).toBe(404);
  });
});

describe("processing", () => {
  it("runs automations for app writes: created, form submitted, updated and button pressed", async () => {
    const note = (text: string) => ({
      type: "update_record" as const,
      tableId,
      recordId: "{{trigger.record.id}}",
      values: { [f.secret]: text },
    });
    await createAutomation(
      open,
      {
        name: "On form",
        enabled: true,
        trigger: { type: "form_submitted", formId },
        steps: [{ id: "s1", ...note("from the form") }],
      },
      "user-olivia",
    );
    await createAutomation(
      open,
      {
        name: "On status",
        enabled: true,
        trigger: { type: "record_updated", tableId, fieldIds: [f.status] },
        steps: [{ id: "s1", ...note("status changed") }],
      },
      "user-olivia",
    );
    const buttonAutomation = await createAutomation(
      open,
      {
        name: "Escalate",
        enabled: true,
        trigger: { type: "button", tableId },
        steps: [
          {
            id: "s1",
            type: "update_record",
            tableId,
            recordId: "{{trigger.record.id}}",
            values: { [f.amount]: "1000" },
          },
        ],
      },
      "user-olivia",
    );
    const record = (await listInterfaces(open, appId)).find((p) => p.id === pages.record)!;
    await updateInterface(open, record.id, {
      layout: {
        ...record.layout,
        elements: [
          ...record.layout.elements,
          el(EL.run, "button", {
            action: "automation",
            automationId: buttonAutomation,
            sourceElementId: PAGE_RECORD,
          }),
        ],
      },
    });
    await publishApp(open, appId);

    as(null);
    expect((await post(pubSubmit, EL.form, { answers: { [f.name]: "Lamp" } })).status).toBe(201);
    const lamp = (await queryRecords(open, { tableId, search: "Lamp", limit: 5 })).records[0]!;
    expect(
      await waitFor(
        () => cellOf(lamp.id, f.secret),
        (v) => v === "from the form",
      ),
    ).toBe("from the form");

    await post(pubUpdate, EL.detail, { recordId: rec.chair, cells: { [f.status]: opt.fresh } });
    expect(
      await waitFor(
        () => cellOf(rec.chair, f.secret),
        (v) => v === "status changed",
      ),
    ).toBe("status changed");

    // The button's automation runs for the record it was pressed on, and only a reachable one.
    expect((await post(pubAction, EL.run, { recordId: rec.desk })).status).toBe(404);
    expect((await post(pubAction, EL.run, {})).status).toBe(404);
    expect((await post(pubAction, EL.run, { recordId: rec.laptop })).status).toBe(200);
    expect(
      await waitFor(
        () => cellOf(rec.laptop, f.amount),
        (v) => v === 1000,
      ),
    ).toBe(1000);
    expect(await cellOf(rec.desk, f.amount)).toBe(30);
  });
});

describe("building", () => {
  it("makes a complete app from a table in one step", async () => {
    as("user-olivia");
    const res = await call(appsRoute.POST, {
      params: { baseId: open.base.id },
      body: { starter: { kind: "table", tableId } },
    });
    expect(res.status).toBe(201);
    const made = res.body as { app: { id: string; token: string }; pages: { name: string }[] };
    expect(made.pages.map((p) => p.name)).toEqual([
      "Requests",
      "Add request",
      "Overview",
      "Request details",
    ]);
    const { preview } = (
      await call((await import("@app/api/bases/[baseId]/apps/[appId]/route")).GET, {
        params: { baseId: open.base.id, appId: made.app.id },
        path: "/?describe=1",
      })
    ).body as { preview: PublicApp };
    // Nothing in a generated app is waiting to be set up.
    const elements = preview.pages.flatMap((p) => p.elements);
    expect(elements.filter((e) => e.hint)).toEqual([]);
    expect(preview.pages.map((p) => p.nav)).toEqual([true, true, true, false]);
    const list = elements.find((e) => e.type === "list")!;
    expect(list.open).toBe("panel");
    expect(list.fields!.map((x) => x.name)).toEqual(["Status", "Amount", "Owner", "Email"]);
    const detail = elements.find((e) => e.type === "detail")!;
    expect(detail.editable).toEqual(expect.arrayContaining([f.name, f.status, f.amount]));
    expect(detail.editable).not.toContain(f.owner);

    await publishApp(open, made.app.id);
    token = made.app.token;
    as("user-kit");
    const rows = await query(list.id);
    expect(rows.body.total).toBe(3);
    const opened = await query(detail.id, { recordId: rec.desk });
    expect(opened.status).toBe(200);
    const formEl = elements.find((e) => e.type === "form")!;
    expect((await post(pubSubmit, formEl.id, { answers: { [f.name]: "Whiteboard" } })).status).toBe(
      201,
    );
  });

  it("plans starters from field types and never leaves an element empty", () => {
    let n = 0;
    const id = () => `id-${++n}`;
    const table = { id: "T", name: "Companies", position: 1, primaryFieldId: "name" };
    const field = (fid: string, type: any, config = {}) => ({
      id: fid,
      tableId: "T",
      name: fid,
      type,
      config,
      position: ++n,
    });
    const plain = buildStarter("table", {
      table,
      fields: [field("name", "text"), field("notes", "long_text")],
      formId: "F",
      baseName: "CRM",
      newId: id,
    });
    // No select, date or number: no dashboard page.
    expect(plain.pages.map((p) => p.name)).toEqual(["Companies", "Add company", "Company details"]);
    const portal = buildStarter("portal", {
      table,
      fields: [field("name", "text")],
      formId: "F",
      baseName: "CRM",
      newId: id,
    });
    expect(portal.settings).toEqual({ access: "signed_in", permission: "submit", rowScope: "own" });
    const def = {
      v: 1 as const,
      name: "x",
      icon: null,
      pages: portal.pages,
      forms: {
        F: {
          tableId: "T",
          name: "Form",
          config: {
            title: "",
            accepting: true,
            allowPrefill: false,
            requireLogin: false,
            fields: [{ fieldId: "name" }],
          },
        },
      },
      views: {},
    };
    const described = describePages(def, { tables: [table], fields: [field("name", "text")] });
    expect(described.flatMap((p) => p.elements).filter((e) => e.hint)).toEqual([]);
    expect(
      buildStarter("blank", { table: null, fields: [], formId: null, baseName: "CRM", newId: id })
        .pages,
    ).toHaveLength(1);
  });

  it("only lets web and mail links out of a button", () => {
    expect(safeUrl("example.com/x")).toBe("https://example.com/x");
    expect(safeUrl("mailto:a@b.co")).toBe("mailto:a@b.co");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", " ", null, "vbscript:x"])
      expect(safeUrl(bad)).toBeNull();
  });

  it("turns the pages of an older base into its first app", async () => {
    const prefix = open.store.prefix;
    const sqlite = env.DB.sqlite;
    sqlite.prepare(`DELETE FROM "${prefix}_apps"`).run();
    sqlite.prepare(`UPDATE "${prefix}_interfaces" SET app_id = NULL`).run();
    sqlite.prepare(`DROP TABLE "${prefix}_apps"`).run();
    sqlite.prepare(`UPDATE "${prefix}_meta" SET value = '3' WHERE key = 'schema_version'`).run();
    localClear();
    const reopened = await openBase((await getBaseById(open.base.id))!, "manage", "user-olivia");
    expect(reopened.schema.version).toBe(4);
    const { apps, pages: adopted } = await listApps(reopened);
    expect(apps).toHaveLength(1);
    expect(apps[0]!.name).toBe("Purchasing");
    expect(apps[0]!.publishedAt).toBeNull();
    expect(apps[0]!.settings.permission).toBe("view");
    expect(adopted.map((p) => p.appId)).toEqual([apps[0]!.id, apps[0]!.id]);
  });
});
