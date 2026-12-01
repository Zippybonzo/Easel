import type { DomainCheck, DomainHealth } from "@/lib/mail/types";

/**
 * Whether a mail domain is set up to receive (Cloudflare Email Routing) and send (Cloudflare
 * Email Sending) properly: the records Cloudflare documents, looked up over DNS-over-HTTPS.
 * Read-only; nothing here changes DNS. Records per
 * developers.cloudflare.com/email-service/concepts/email-authentication.
 */

type Answer = { name: string; type: number; data: string };

async function lookup(name: string, type: "TXT" | "MX" | "CNAME"): Promise<string[] | null> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
      { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { Status: number; Answer?: Answer[] };
    if (body.Status === 3) return [];
    if (body.Status !== 0) return null;
    // TXT data arrives quoted and sometimes split into several strings.
    return (body.Answer ?? []).map((a) =>
      a.data.replace(/"\s+"/g, "").replace(/^"|"$/g, "").trim(),
    );
  } catch {
    return null;
  }
}

const spfOf = (txt: string[] | null) => txt?.find((t) => /^v=spf1\b/i.test(t)) ?? null;

export async function domainHealth(domain: string): Promise<DomainHealth> {
  const [mx, rootTxt, routingDkim, bounceTxt, sendingDkim, dmarcTxt] = await Promise.all([
    lookup(domain, "MX"),
    lookup(domain, "TXT"),
    lookup(`cf2024-1._domainkey.${domain}`, "TXT"),
    lookup(`cf-bounce.${domain}`, "TXT"),
    lookup(`cf-bounce._domainkey.${domain}`, "TXT"),
    lookup(`_dmarc.${domain}`, "TXT"),
  ]);
  const checks: DomainCheck[] = [];
  const unknown = (v: unknown) => v === null;

  const cfMx = (mx ?? []).filter((m) => /\.mx\.cloudflare\.net\.?$/i.test(m));
  checks.push({
    id: "mx",
    area: "receive",
    label: "MX records point at Cloudflare Email Routing",
    status: unknown(mx)
      ? "unknown"
      : cfMx.length
        ? cfMx.length === mx!.length
          ? "ok"
          : "warn"
        : "missing",
    found: mx ?? [],
    expected: [
      `MX ${domain} route1.mx.cloudflare.net`,
      `MX ${domain} route2.mx.cloudflare.net`,
      `MX ${domain} route3.mx.cloudflare.net`,
    ],
    fix: "Dashboard → your domain → Email → Email Routing → Enable (it adds the MX records).",
  });

  const rootSpf = spfOf(rootTxt);
  checks.push({
    id: "spf-root",
    area: "receive",
    label: "SPF on the domain allows Cloudflare",
    status: unknown(rootTxt)
      ? "unknown"
      : !rootSpf
        ? "missing"
        : /include:_spf\.mx\.cloudflare\.net/i.test(rootSpf)
          ? "ok"
          : "warn",
    found: rootSpf ? [rootSpf] : [],
    expected: [`TXT ${domain} "v=spf1 include:_spf.mx.cloudflare.net ~all"`],
    fix: "One SPF record only: add include:_spf.mx.cloudflare.net to it (and include:_spf.google.com too if Gmail sends as this domain).",
  });

  checks.push({
    id: "dkim-routing",
    area: "receive",
    label: "DKIM for Email Routing (cf2024-1)",
    status: unknown(routingDkim)
      ? "unknown"
      : routingDkim!.some((t) => /v=DKIM1|p=/i.test(t))
        ? "ok"
        : "missing",
    found: routingDkim ?? [],
    expected: [`TXT cf2024-1._domainkey.${domain} "v=DKIM1; …"`],
    fix: "Added by Email Routing; re-enable routing or copy the record from Email Routing → Settings.",
  });

  const bounceSpf = spfOf(bounceTxt);
  checks.push({
    id: "spf-sending",
    area: "send",
    label: "SPF for Email Sending (cf-bounce)",
    status: unknown(bounceTxt)
      ? "unknown"
      : bounceSpf && /include:_spf\.mx\.cloudflare\.net/i.test(bounceSpf)
        ? "ok"
        : "missing",
    found: bounceSpf ? [bounceSpf] : [],
    expected: [`TXT cf-bounce.${domain} "v=spf1 include:_spf.mx.cloudflare.net ~all"`],
    fix: `Run: npx wrangler email sending enable ${domain} (or Dashboard → Email Service → Onboard domain). It adds this record.`,
  });

  checks.push({
    id: "dkim-sending",
    area: "send",
    label: "DKIM for Email Sending (cf-bounce)",
    status: unknown(sendingDkim)
      ? "unknown"
      : sendingDkim!.some((t) => /v=DKIM1|p=/i.test(t))
        ? "ok"
        : "missing",
    found: sendingDkim ?? [],
    expected: [`cf-bounce._domainkey.${domain} (DKIM key from Cloudflare)`],
    fix: `Added when the domain is onboarded for sending: npx wrangler email sending enable ${domain}. Check with: npx wrangler email sending dns get ${domain}`,
  });

  const dmarc = dmarcTxt?.find((t) => /^v=DMARC1/i.test(t)) ?? null;
  const policy = dmarc ? /;\s*p=(\w+)/i.exec(dmarc)?.[1]?.toLowerCase() : null;
  checks.push({
    id: "dmarc",
    area: "both",
    label: "DMARC policy",
    status: unknown(dmarcTxt) ? "unknown" : !dmarc ? "missing" : policy === "none" ? "warn" : "ok",
    found: dmarc ? [dmarc] : [],
    expected: [`TXT _dmarc.${domain} "v=DMARC1; p=quarantine; rua=mailto:…"`],
    fix:
      policy === "none"
        ? "Monitoring only (p=none). Once sending passes SPF and DKIM for a week or two, move to p=quarantine, then p=reject."
        : "Add a DMARC record; start with p=none, then tighten.",
  });

  const receive = checks
    .filter((c) => c.area !== "send")
    .every((c) => c.status === "ok" || c.status === "warn");
  const send = checks.filter((c) => c.area === "send").every((c) => c.status === "ok");
  return { domain, receive, send, checks, checkedAt: new Date().toISOString() };
}
