import { badRequest, forbidden, notFound, unauthorized } from "@/lib/errors";
import { clientIp, json } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { z } from "zod";
import {
  type AppContext,
  pressButton,
  queryElement,
  requireFile,
  submitElement,
  updateViaElement,
} from "./app-runtime";
import { draftContext, guardRead, guardWrite, resolvePublishedApp } from "./apps";
import { serveBaseFile } from "./files";
import { requireBase } from "./registry";
import { readBody, zUlid } from "./zod";

/**
 * The request side of an app's runtime, shared by the published routes (`/api/apps/:token`)
 * and the builder's preview (`/api/bases/:id/apps/:appId`). The two differ only in where the
 * `AppContext` comes from. Every body is a strict schema: a key it does not list (a table, a
 * field list, a filter) is refused rather than ignored, so nothing can ride along.
 */
export type ElementOp = "query" | "submit" | "update" | "action";

const zTurnstile = z.string().max(4000).nullable().optional();

const zQuery = z
  .object({
    recordId: z.number().int().positive().optional(),
    search: z.string().max(200).optional(),
    sort: z
      .object({ fieldId: zUlid, dir: z.enum(["asc", "desc"]) })
      .strict()
      .nullable()
      .optional(),
    offset: z.number().int().min(0).max(1_000_000).optional(),
    controls: z.record(z.string().max(40), z.any()).optional(),
  })
  .strict();

const zSubmit = z
  .object({
    answers: z.record(z.string().max(40), z.any()),
    turnstileToken: zTurnstile,
    website: z.string().max(500).nullable().optional(),
  })
  .strict();

const zUpdate = z
  .object({
    recordId: z.number().int().positive(),
    cells: z.record(zUlid, z.any()).refine((c) => Object.keys(c).length <= 60, "Too many fields"),
    turnstileToken: zTurnstile,
  })
  .strict();

const zAction = z
  .object({ recordId: z.number().int().positive().optional(), turnstileToken: zTurnstile })
  .strict();

const ELEMENT_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** The context of a published app for this request, or the error that says why not. */
export async function publishedContext(token: string): Promise<AppContext> {
  const found = await resolvePublishedApp(token, await getAuth());
  if (found.state === "missing") throw notFound("App not found");
  if (found.state === "signin") throw unauthorized("Sign in to use this app");
  if (found.state === "members_only")
    throw forbidden(`This app is only open to members of ${found.workspaceName}`);
  return found.ctx;
}

/** The context of an app's draft, for someone who can open its base. */
export async function previewContext(baseId: string, appId: string): Promise<AppContext> {
  return draftContext(await requireBase(baseId, "read"), appId);
}

/** A file in an attachment field an element shows, for a record the visitor can see there. */
export async function elementFile(
  ctx: AppContext,
  elementId: string,
  fileId: string,
  request: Request,
): Promise<Response> {
  if (!ELEMENT_ID.test(elementId)) throw notFound("File not found");
  await guardRead(ctx, await clientIp());
  const recordId = Number(new URL(request.url).searchParams.get("r"));
  await requireFile(ctx, elementId, recordId, fileId);
  return serveBaseFile(ctx.open, fileId, request);
}

export async function elementOp(
  ctx: AppContext,
  op: ElementOp,
  elementId: string,
  request: Request,
): Promise<Response> {
  if (!ELEMENT_ID.test(elementId)) throw notFound("That part of the app no longer exists");
  const ip = await clientIp();
  if (op === "query") {
    const input = await readBody(request, zQuery);
    await guardRead(ctx, ip);
    return json(await queryElement(ctx, elementId, input));
  }
  if (op === "submit") {
    const input = await readBody(request, zSubmit);
    await guardWrite(ctx, { ip, turnstileToken: input.turnstileToken });
    // A filled honeypot gets the thanks and nothing else.
    if (input.website) return json({ ok: true, thankYou: "Thanks for your response." });
    const result = await submitElement(ctx, elementId, input.answers);
    if (result.errors)
      return json(
        {
          error: {
            code: "bad_request",
            message: "Some answers need attention",
            details: { errors: result.errors },
          },
        },
        { status: 422 },
      );
    return json({ ok: true, thankYou: result.thankYou }, { status: 201 });
  }
  if (op === "update") {
    const input = await readBody(request, zUpdate);
    await guardWrite(ctx, { ip, turnstileToken: input.turnstileToken });
    return json({ record: await updateViaElement(ctx, elementId, input.recordId, input.cells) });
  }
  if (op === "action") {
    const input = await readBody(request, zAction);
    await guardWrite(ctx, { ip, turnstileToken: input.turnstileToken });
    return json(await pressButton(ctx, elementId, input.recordId));
  }
  throw badRequest("Unknown operation");
}
