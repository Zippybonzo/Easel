"use client";

import { type TurnstileHandle, TurnstileWidget } from "@/forms/turnstile";
import { ApiError, apiPost } from "@/lib/fetcher";
import { useMemo, useRef, useState } from "react";
import type { PublicForm } from "../../forms";
import type { BaseField } from "../../types";
import { parseText } from "../../values";
import { FormRenderer } from "./form-renderer";

type SubmitResult = {
  ok: boolean;
  errors?: Record<string, string>;
  thankYou?: string;
  redirectUrl?: string | null;
};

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
  const turnstileRef = useRef<TurnstileHandle | null>(null);
  const [honeypot, setHoneypot] = useState("");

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

  // The server spends the token on every attempt, so a failed attempt needs a fresh challenge.
  const failed = (result: SubmitResult): SubmitResult => {
    turnstileRef.current?.reset();
    return result;
  };

  return (
    <main className="easel-page-enter min-h-screen bg-[var(--bg-primary)]">
      <FormRenderer
        form={form}
        initial={initial}
        onSubmit={async (answers): Promise<SubmitResult> => {
          try {
            const res = await apiPost<SubmitResult>(`/bf/${token}/submit`, {
              answers,
              turnstileToken: turnstile,
              website: honeypot || null,
            });
            return res.ok ? res : failed(res);
          } catch (e) {
            if (
              e instanceof ApiError &&
              (e.details as { errors?: Record<string, string> } | undefined)?.errors
            )
              return failed({
                ok: false,
                errors: (e.details as { errors: Record<string, string> }).errors,
              });
            return failed({
              ok: false,
              errors: {
                _form: (e as Error).message || "Your response could not be sent. Try again.",
              },
            });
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
            {turnstileSiteKey ? (
              <TurnstileWidget
                ref={turnstileRef}
                id="easel-base-turnstile"
                className="mt-6"
                siteKey={turnstileSiteKey}
                onToken={setTurnstile}
              />
            ) : null}
          </>
        }
      />
      <p className="px-6 pb-8 text-center text-[12px] text-[var(--text-tertiary)]">
        A form from {workspaceName} · Made with Easel
      </p>
    </main>
  );
}
