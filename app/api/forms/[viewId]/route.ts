import { isHttpsUrl } from "@/forms/sections";
import { badRequest } from "@/lib/errors";
import { zPageCover, zPageIcon } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { loadForm, updateForm } from "@/server/db/queries/forms";
import { requireLinkedValues } from "@/server/db/queries/row-writes";
import { syncFormFileRefs } from "@/server/files";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const zRedirectUrl = z
  .string()
  .max(2000)
  .refine((v) => v === "" || isHttpsUrl(v), "Redirects must be an https URL");

const zSettings = z
  .object({
    title: z.string().max(500),
    description: z.array(z.any()).max(500),
    submitLabel: z.string().max(80),
    confirmationType: z.enum(["message", "redirect"]),
    confirmationMessage: z.string().max(5000),
    redirectUrl: zRedirectUrl.nullable(),
    requireLogin: z.boolean(),
    onePerUser: z.boolean(),
    accepting: z.boolean(),
    allowAnother: z.boolean(),
    closesAt: z.string().datetime({ offset: true }).nullable(),
    responseLimit: z.number().int().min(0).max(1_000_000).nullable(),
    notifyInApp: z.boolean(),
    notifyDiscord: z.boolean(),
    anonymousResponses: z.boolean(),
    honeypot: z.boolean(),
    minFillSeconds: z.number().int().min(0).max(600).nullable(),
    hiddenDefaults: z.record(z.string().max(64), z.unknown()).nullable(),
    submitterPropertyId: z.string().max(64).nullable(),
    coverJson: zPageCover.nullable(),
    iconJson: zPageIcon.nullable(),
  })
  .partial()
  .strict();

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const form = await loadForm(viewId);
  await requirePermission(user, form.databaseId, "view");
  return json(form);
});

export const PATCH = route(async (request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadForm(viewId);
  await requirePermission(user, existing.databaseId, "edit");
  const body = await parseBody(
    request,
    z
      .object({
        document: z.array(z.any()).optional(),
        settings: zSettings.optional(),
        regenerateToken: z.boolean().optional(),
      })
      .strict(),
  );
  const merged = { ...existing.settings, ...(body.settings ?? {}) };
  if (merged.anonymousResponses && merged.onePerUser)
    throw badRequest("One response per person cannot be combined with anonymous responses");
  if (merged.anonymousResponses && merged.submitterPropertyId)
    throw badRequest("Anonymous responses cannot record the responder");
  const properties = new Map(existing.properties.map((p) => [p.id, p]));
  const submitter = body.settings?.submitterPropertyId;
  if (submitter && properties.get(submitter)?.type !== "person")
    throw badRequest("Responders can only be recorded in a person property");
  const hiddenDefaults = body.settings?.hiddenDefaults ?? {};
  for (const propertyId of Object.keys(hiddenDefaults))
    if (!properties.has(propertyId))
      throw badRequest("Hidden defaults must use this database's properties");
  await requireLinkedValues(user, existing.databaseId, hiddenDefaults);
  const form = await updateForm(viewId, body as any);
  if (body.document || body.settings)
    await syncFormFileRefs(
      viewId,
      form.databaseId,
      { blocks: form.document, cover: form.settings.coverJson, icon: form.settings.iconJson },
      user,
    );
  return json(form);
});
