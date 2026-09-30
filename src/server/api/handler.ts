import { AppError, badRequest, forbidden, unauthorized } from "@/lib/errors";
import { headers } from "next/headers";
import { ZodError, type ZodSchema } from "zod";
import { type AuthContext, getAuth } from "../auth/current-user";
import { env } from "../cf";

export type RouteContext<P = Record<string, string>> = {
  params: Promise<P>;
};

export function json(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError)
    return Response.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status },
    );
  if (error instanceof ZodError)
    return Response.json(
      { error: { code: "bad_request", message: "Invalid request", details: error.flatten() } },
      { status: 400 },
    );
  const detail = error instanceof Error ? error.message : String(error);
  const cause =
    error instanceof Error && error.cause
      ? error.cause instanceof Error
        ? error.cause.message
        : String(error.cause)
      : null;
  console.error("api error", detail, cause ?? "", error);
  return Response.json(
    { error: { code: "internal", message: "Something went wrong" } },
    { status: 500 },
  );
}

export async function checkOrigin(): Promise<void> {
  const h = await headers();
  if (h.get("authorization")?.startsWith("Bearer ")) return;
  const origin = h.get("origin");
  if (!origin) return;
  const appUrl = env().APP_URL;
  try {
    if (new URL(origin).host !== new URL(appUrl).host && !origin.includes("localhost"))
      throw badRequest("Cross-origin request rejected");
  } catch {
    throw badRequest("Cross-origin request rejected");
  }
}

async function requireWriteScope(allowDuringInspect: boolean): Promise<void> {
  const h = await headers();
  const bearer = h.get("authorization")?.startsWith("Bearer ");
  const inspecting = (h.get("cookie") ?? "").includes("easel_inspect=");
  if (!bearer && !inspecting) return;
  const auth = await getAuth();
  if (auth?.user.inspect) {
    if (allowDuringInspect) return;
    throw forbidden("Inspect mode is read-only");
  }
  if (auth?.scopes && !auth.scopes.includes("write"))
    throw forbidden('This token is missing the "write" scope');
}

export async function requireAuthContext(): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) throw unauthorized();
  return auth;
}

export async function parseBody<T>(request: Request, schema: ZodSchema<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw badRequest("Expected a JSON body");
  }
  return schema.parse(raw);
}

export function parseQuery<T>(request: Request, schema: ZodSchema<T>): T {
  const url = new URL(request.url);
  return schema.parse(Object.fromEntries(url.searchParams));
}

export type Handler = (request: Request, context: RouteContext<any>) => Promise<Response>;

export function route(handler: Handler, options: { allowDuringInspect?: boolean } = {}): Handler {
  return async (request, context) => {
    try {
      if (request.method !== "GET") {
        await checkOrigin();
        await requireWriteScope(options.allowDuringInspect === true);
      }
      return await handler(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export const clientIp = async (): Promise<string | null> => {
  const h = await headers();
  return h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
};
