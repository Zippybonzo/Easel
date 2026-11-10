import { json, route } from "@/server/api/handler";
import { deleteForm, getForm, updateForm } from "@/server/bases/forms";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zFilter, zUlid } from "@/server/bases/zod";
import { z } from "zod";

const zFormConfig = z.object({
  title: z.string().max(200),
  description: z.string().max(5000).optional(),
  cover: z.string().max(20).nullable().optional(),
  submitLabel: z.string().max(60).optional(),
  thankYou: z.string().max(2000).optional(),
  redirectUrl: z.string().max(2000).nullable().optional(),
  accepting: z.boolean(),
  allowPrefill: z.boolean(),
  requireLogin: z.boolean(),
  fields: z
    .array(
      z.object({
        fieldId: zUlid,
        label: z.string().max(200).optional(),
        help: z.string().max(1000).optional(),
        required: z.boolean().optional(),
        defaultValue: z.any().optional(),
        showIf: zFilter.nullable().optional(),
      }),
    )
    .max(100),
});

export const GET = route(async (_request, { params }) => {
  const { baseId, formId } = await params;
  const open = await requireBase(baseId, "read");
  return json({ form: await getForm(open, formId) });
});

export const PATCH = route(async (request, { params }) => {
  const { baseId, formId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({ name: z.string().max(120).optional(), config: zFormConfig.optional() }),
  );
  return json({ form: await updateForm(open, formId, input) });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, formId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteForm(open, formId);
  return new Response(null, { status: 204 });
});
