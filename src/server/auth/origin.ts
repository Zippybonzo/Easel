import { env } from "../cf";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).host.toLowerCase();
  } catch {
    return null;
  }
}

const hostname = (host: string) => host.replace(/:\d+$/, "");

export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  return host ? `${url.protocol}//${host}` : url.origin;
}

export function isTrustedOrigin(origin: string, requestHost: string | null): boolean {
  const from = hostOf(origin);
  if (!from) return false;
  const self = hostOf(requestHost);
  if (self && from === self) return true;
  const app = hostOf(env().APP_URL);
  if (app && from === app) return true;
  return LOCAL_HOSTS.has(hostname(from)) && !!self && LOCAL_HOSTS.has(hostname(self));
}
