"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Check, Copy } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { ApiTokens } from "./api-tokens";
import { useSettingsNav } from "./nav-context";
import { SettingsCode, SettingsRow, SettingsSection } from "./primitives";

function CodeBlock({ code, label }: { code: string; label: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative my-2 rounded-[8px] bg-[var(--bg-secondary)]" data-settings-row>
      <pre
        aria-label={label}
        className="easel-scroll overflow-x-auto px-3 py-2.5 pr-10 font-mono text-[12px] leading-[18px] text-[var(--text-primary)]"
      >
        {code}
      </pre>
      <Tooltip label={copied ? "Copied" : "Copy"}>
        <button
          type="button"
          className={cn(
            iconButtonSmClass,
            "easel-hover-reveal absolute right-2 top-2 text-[var(--text-tertiary)]",
          )}
          aria-label={`Copy ${label}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            } catch {
              toast("Could not copy", { tone: "error" });
            }
          }}
        >
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        </button>
      </Tooltip>
    </div>
  );
}

const VERIFY = `// Node: check the x-easel-signature header before trusting a delivery
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}`;

export function DeveloperSettings({ canManage }: { canManage: boolean }) {
  const { workspace } = useWorkspace();
  const go = useSettingsNav();
  const [hookCount, setHookCount] = useState<number | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  useEffect(() => {
    if (!canManage) return;
    apiGet<{ webhooks: unknown[] }>("/api/workspace/webhooks")
      .then((r) => setHookCount(r.webhooks.length))
      .catch(() => {});
  }, [canManage]);

  return (
    <>
      <ApiTokens />

      <SettingsSection
        title="Using the API"
        description="The REST API is the same one the Easel app uses. Errors come back as JSON with a code and a message."
      >
        <SettingsRow label="Base URL" control={<SettingsCode>{origin}/api</SettingsCode>} />
        <SettingsRow
          label="Authentication"
          description="Send your token as a bearer token. A token only works in the workspace it was made in."
          control={<SettingsCode>Authorization: Bearer easel_…</SettingsCode>}
        />
        <CodeBlock
          label="example request"
          code={`curl ${origin}/api/sidebar \\\n  -H "Authorization: Bearer $EASEL_TOKEN"`}
        />
        <SettingsRow
          label="Reference"
          description={
            <>
              Every route is listed in <code className="font-mono">docs/api.md</code> in the Easel
              repository, and <code className="font-mono">pnpm docs:api</code> writes an OpenAPI 3.1
              file from the same schemas the server uses.
            </>
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Webhooks"
        description={`Get a signed POST when pages, rows or comments change in ${workspace.name}.`}
      >
        <SettingsRow
          label={
            canManage
              ? hookCount === null
                ? "Workspace webhooks"
                : hookCount === 1
                  ? "1 webhook"
                  : `${hookCount} webhooks`
              : "Workspace webhooks"
          }
          description={
            canManage
              ? "Add endpoints, choose events and send test deliveries in Connections."
              : "Workspace admins manage webhooks in Connections."
          }
          control={
            canManage ? (
              <Button size="sm" variant="outline" onClick={() => go("connections")}>
                Open Connections
              </Button>
            ) : null
          }
        />
        <SettingsRow
          label="Verifying deliveries"
          description="Each request has x-easel-event, x-easel-delivery and x-easel-signature headers. The signature is an HMAC-SHA256 of the timestamp and the raw body, made with the webhook’s signing secret."
        />
        <CodeBlock label="verification example" code={VERIFY} />
      </SettingsSection>
    </>
  );
}
