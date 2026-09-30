import type { PropertyDTO } from "@/database/types";
import { badRequest } from "@/lib/errors";
import { hmacHex } from "@/lib/hash";
import { all } from "../db/client";
import { getQuotas } from "../tenancy/workspaces";

export const MAX_FILE_QUESTION_COUNT = 10;
export const DEFAULT_FILE_QUESTION_COUNT = 5;
const FILL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function acceptsFile(accept: unknown, name: string, mime: string): boolean {
  if (!Array.isArray(accept) || !accept.length) return true;
  const lower = name.toLowerCase();
  const type = mime.toLowerCase();
  return accept.some((entry) => {
    if (typeof entry !== "string") return false;
    const rule = entry.trim().toLowerCase();
    if (rule.startsWith(".")) return lower.endsWith(rule);
    if (rule.endsWith("/*")) return type.startsWith(rule.slice(0, -1));
    return type === rule;
  });
}

export async function requireFileAnswers(input: {
  prop: PropertyDTO;
  override: Record<string, any> | undefined;
  ids: string[];
  userId: string | null;
  workspaceId: string;
}): Promise<void> {
  const { prop, override, ids, userId, workspaceId } = input;
  if (!ids.length) return;
  if (!userId) throw badRequest(`${prop.name}: sign in to attach files`);
  const maxCount = Math.min(
    MAX_FILE_QUESTION_COUNT,
    Math.max(1, finite(override?.maxCount) ?? DEFAULT_FILE_QUESTION_COUNT),
  );
  const unique = [...new Set(ids)];
  if (unique.length > maxCount) throw badRequest(`${prop.name}: attach at most ${maxCount} files`);
  const quotas = await getQuotas(workspaceId);
  const maxSize = Math.min(
    finite(override?.maxSizeBytes) ?? quotas.perFileBytes,
    quotas.perFileBytes,
  );
  const rows = await all<{
    id: string;
    name: string;
    mime: string;
    size: number;
    uploaded_by: string | null;
    workspace_id: string | null;
    status: string;
    kind: string;
  }>(
    `SELECT id, name, mime, size, uploaded_by, workspace_id, status, kind FROM files WHERE id IN (${unique.map(() => "?").join(",")})`,
    unique,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of unique) {
    const file = byId.get(id);
    if (
      !file ||
      file.workspace_id !== workspaceId ||
      file.uploaded_by !== userId ||
      file.status !== "ready" ||
      file.kind !== "upload"
    )
      throw badRequest(`${prop.name}: a file could not be found — upload it again`);
    if (file.size > maxSize) throw badRequest(`${prop.name}: ${file.name} is too large`);
    if (!acceptsFile(override?.accept, file.name, file.mime))
      throw badRequest(`${prop.name}: ${file.name} is not an accepted file type`);
  }
}

export async function issueFillToken(secret: string, viewId: string): Promise<string> {
  const issued = Date.now();
  return `${issued}.${await hmacHex(secret, `fill:${viewId}:${issued}`)}`;
}

export async function fillElapsedMs(
  secret: string,
  viewId: string,
  token: string | null | undefined,
): Promise<number | null> {
  if (!token) return null;
  const [stamp, signature] = token.split(".");
  const issued = Number(stamp);
  if (!signature || !Number.isFinite(issued)) return null;
  if ((await hmacHex(secret, `fill:${viewId}:${issued}`)) !== signature) return null;
  const elapsed = Date.now() - issued;
  return elapsed < 0 || elapsed > FILL_TOKEN_TTL_MS ? Number.POSITIVE_INFINITY : elapsed;
}
