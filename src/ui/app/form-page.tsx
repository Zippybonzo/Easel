"use client";

import { type FormPayload, FormRuntime } from "@/forms/runtime";

export function FormPage({
  form,
  turnstileSiteKey,
  loggedIn,
}: {
  form: FormPayload;
  turnstileSiteKey: string | null;
  loggedIn: boolean;
}) {
  return <FormRuntime form={form} turnstileSiteKey={turnstileSiteKey} loggedIn={loggedIn} />;
}
