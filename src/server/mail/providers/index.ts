import type { MailAccountKind } from "@/lib/mail/types";
import { gmailProvider } from "./gmail";
import type { AccountRecord, MailProvider } from "./types";
import { retiredProvider, workerProvider } from "./worker";

/** Every kind of account Mail can hold. A new provider is one file and one line here. */
const PROVIDERS: Partial<Record<MailAccountKind, MailProvider>> = {
  gmail: gmailProvider,
  worker: workerProvider,
  retired: retiredProvider,
};

export function registerProvider(provider: MailProvider): void {
  PROVIDERS[provider.kind] = provider;
}

export function providerFor(account: Pick<AccountRecord, "kind">): MailProvider {
  const provider = PROVIDERS[account.kind as MailAccountKind];
  if (!provider) throw new Error(`No mail provider for “${account.kind}”`);
  return provider;
}

export type { AccountRecord, MailProvider } from "./types";
