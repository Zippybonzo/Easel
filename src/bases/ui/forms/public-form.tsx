"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { useEffect, useMemo, useState } from "react";
import type { PublicForm } from "../../forms";
import type { BaseField } from "../../types";
import { parseText } from "../../values";
import { FormRenderer } from "./form-renderer";

export function PublicBaseForm({
  token,
  form,
  prefill,
  workspaceName,
  turnstileSiteKey,
}: {
  token: string;
  form: PublicForm;
  prefill: Record<string, string>;
  workspaceName: string;
  turnstileSiteKey: string | null;
}) {
  const [turnstile, setTurnstile] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");
  useEffect(() => {
    if (!turnstileSiteKey) return;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      (window as any).turnstile?.render("#easel-base-turnstile", {
        sitekey: turnstileSiteKey,
        callback: setTurnstile,
      });
    };
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [turnstileSiteKey]);

  const initial = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const q of form.fields) {
      const text = prefill[q.fieldId];
      if (text === undefined) continue;
      const field: BaseField = {
        id: q.fieldId,
        tableId: "",
        name: q.label,
        type: q.type,
        config: q.config,
        position: 0,
      };
      const v = parseText(field, text);
      if (v !== undefined && v !== null) out[q.fieldId] = v;
    }
    return out;
  }, [form, prefill]);

  return (
    <main className="easel-page-enter min-h-screen bg-[var(--bg-primary)]">
      <FormRenderer
        form={form}
        initial={initial}
        onSubmit={async (answers) => {
          try {
            const res = await apiPost<{
              ok: boolean;
              thankYou?: string;
              redirectUrl?: string | null;
            }>(`/bf/${token}/submit`, {
              answers,
              turnstileToken: turnstile,
              website: honeypot || null,
            });
            return res;
          } catch (e) {
            if (
              e instanceof ApiError &&
              (e.details as { errors?: Record<string, string> } | undefined)?.errors
            )
              return {
                ok: false,
                errors: (e.details as { errors: Record<string, string> }).errors,
              };
            return {
              ok: false,
              errors: {
                _form: (e as Error).message || "Your response could not be sent. Try again.",
              },
            };
          }
        }}
        footer={
          <>
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden
              name="website"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              className="absolute -left-[9999px] h-px w-px opacity-0"
            />
            {turnstileSiteKey ? <div id="easel-base-turnstile" className="mt-6" /> : null}
          </>
        }
      />
      <p className="px-6 pb-8 text-center text-[12px] text-[var(--text-tertiary)]">
        A form from {workspaceName} · Made with Easel
      </p>
    </main>
  );
}
