type HeaderSource = { get(name: string): string | null };

export type FrameVerdict = "allowed" | "blocked";

function sourceMatches(source: string, embedder: URL): boolean {
  const value = source.trim();
  if (!value) return false;
  if (value === "*") return embedder.protocol === "https:" || embedder.protocol === "http:";
  if (/^[a-z][a-z0-9+.-]*:$/i.test(value)) return embedder.protocol === value.toLowerCase();
  if (value.startsWith("'")) return false;
  const match = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:]+|\*)(?::(\d+|\*))?(\/.*)?$/i.exec(
    value,
  );
  if (!match) return false;
  const [, scheme, wildcard, host, port] = match;
  if (scheme && `${scheme.toLowerCase()}:` !== embedder.protocol) return false;
  if (!scheme && embedder.protocol !== "https:" && embedder.protocol !== "http:") return false;
  const target = embedder.hostname.toLowerCase();
  const wanted = host!.toLowerCase();
  if (wanted !== "*") {
    if (wildcard ? !target.endsWith(`.${wanted}`) : target !== wanted) return false;
  }
  if (port && port !== "*") {
    const actual = embedder.port || (embedder.protocol === "https:" ? "443" : "80");
    if (actual !== port) return false;
  }
  return true;
}

function frameAncestors(csp: string): string[][] {
  const lists: string[][] = [];
  for (const policy of csp.split(",")) {
    for (const directive of policy.split(";")) {
      const [name, ...values] = directive.trim().split(/\s+/);
      if (name?.toLowerCase() === "frame-ancestors") lists.push(values);
    }
  }
  return lists;
}

export function frameVerdict(headers: HeaderSource, embedderOrigin: string): FrameVerdict {
  const embedder = new URL(embedderOrigin);
  const policies = frameAncestors(headers.get("content-security-policy") ?? "");
  if (policies.length)
    return policies.every((sources) => sources.some((source) => sourceMatches(source, embedder)))
      ? "allowed"
      : "blocked";
  const xfo = (headers.get("x-frame-options") ?? "").toLowerCase();
  if (xfo.split(",").some((v) => ["deny", "sameorigin"].includes(v.trim()))) return "blocked";
  return "allowed";
}
