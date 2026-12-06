import type { AiConnectionConfig } from "../../db/schema";

export type ConnectionTarget = {
  kind: "mcp" | "http";
  url: string;
  secret: string | null;
  authHeader?: string;
  authScheme?: "bearer" | "raw";
  tool?: AiConnectionConfig["tool"];
};

/** The header a credential travels in: `Authorization: Bearer …` unless the connection says otherwise. */
export function authHeaders(
  target: Pick<ConnectionTarget, "secret" | "authHeader" | "authScheme">,
): Record<string, string> {
  if (!target.secret) return {};
  const name = target.authHeader ?? "Authorization";
  const scheme = target.authScheme ?? (name.toLowerCase() === "authorization" ? "bearer" : "raw");
  return { [name]: scheme === "bearer" ? `Bearer ${target.secret}` : target.secret };
}
