"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { ExternalLink, Lock, Mail } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useId, useState } from "react";

/**
 * Connecting mailboxes that aren't Gmail: Outlook / Microsoft 365 through Microsoft's sign-in,
 * and anything else that speaks IMAP + SMTP. The Mail screen places these where it wants them.
 */

export function ConnectOutlookButton({
  configured,
  className,
}: {
  configured: boolean;
  className?: string;
}) {
  if (!configured)
    return (
      <Button
        variant="outline"
        disabled
        className={className}
        title="An admin needs to set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET first"
      >
        <Mail size={16} /> Outlook isn’t set up here yet
      </Button>
    );
  return (
    <Button variant="outline" asChild className={className}>
      {/* A full navigation: the sign-in happens on Microsoft's site and comes back to Mail. */}
      <a href="/api/mail/outlook/connect">
        <Mail size={16} /> Connect Outlook
        <ExternalLink size={14} className="text-[var(--text-tertiary)]" />
      </a>
    </Button>
  );
}

type Secure = "tls" | "starttls";
type Preset = {
  id: string;
  label: string;
  imap: { host: string; port: number; secure: Secure };
  smtp: { host: string; port: number; secure: Secure };
  hint?: string;
};

/** Well-known providers, so most people only type their address and password. */
export const IMAP_PRESETS: Preset[] = [
  {
    id: "fastmail",
    label: "Fastmail",
    imap: { host: "imap.fastmail.com", port: 993, secure: "tls" },
    smtp: { host: "smtp.fastmail.com", port: 465, secure: "tls" },
    hint: "Use an app password from Fastmail’s Privacy & Security settings.",
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    imap: { host: "imap.mail.me.com", port: 993, secure: "tls" },
    smtp: { host: "smtp.mail.me.com", port: 587, secure: "starttls" },
    hint: "Use an app-specific password from your Apple Account settings.",
  },
  {
    id: "gmail",
    label: "Gmail (app password)",
    imap: { host: "imap.gmail.com", port: 993, secure: "tls" },
    smtp: { host: "smtp.gmail.com", port: 465, secure: "tls" },
    hint: "Needs 2-Step Verification and an app password from your Google Account.",
  },
  {
    id: "outlook",
    label: "Outlook.com (IMAP)",
    imap: { host: "outlook.office365.com", port: 993, secure: "tls" },
    smtp: { host: "smtp.office365.com", port: 587, secure: "starttls" },
    hint: "Connect Outlook above is easier; use this only if your organisation allows IMAP.",
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    imap: { host: "imap.mail.yahoo.com", port: 993, secure: "tls" },
    smtp: { host: "smtp.mail.yahoo.com", port: 465, secure: "tls" },
    hint: "Use an app password from Yahoo’s account security page.",
  },
  {
    id: "custom",
    label: "Another provider",
    imap: { host: "", port: 993, secure: "tls" },
    smtp: { host: "", port: 465, secure: "tls" },
  },
];

/** A guess at the preset from the address's domain. */
export function presetFor(address: string): Preset | null {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  if (/^(fastmail\.(com|fm)|messagingengine\.com)$/.test(domain)) return IMAP_PRESETS[0]!;
  if (/^(icloud|me|mac)\.com$/.test(domain)) return IMAP_PRESETS[1]!;
  if (/^(gmail|googlemail)\.com$/.test(domain)) return IMAP_PRESETS[2]!;
  if (/^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)) return IMAP_PRESETS[3]!;
  if (/^(yahoo|ymail)\.[a-z.]+$/.test(domain)) return IMAP_PRESETS[4]!;
  return null;
}

const SECURE_OPTIONS = [
  { value: "tls", label: "SSL/TLS" },
  { value: "starttls", label: "STARTTLS" },
];

function ServerFields({
  title,
  value,
  onChange,
}: {
  title: string;
  value: { host: string; port: number; secure: Secure };
  onChange: (next: { host: string; port: number; secure: Secure }) => void;
}) {
  const id = useId();
  return (
    <fieldset className="grid grid-cols-[1fr_72px_112px] items-end gap-2">
      <legend className="mb-1 text-[12px] font-medium text-[var(--text-secondary)]">{title}</legend>
      <label className="min-w-0" htmlFor={`${id}-host`}>
        <span className="sr-only">{title} server</span>
        <Input
          id={`${id}-host`}
          placeholder="mail.example.com"
          value={value.host}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange({ ...value, host: e.target.value.trim() })}
        />
      </label>
      <label htmlFor={`${id}-port`}>
        <span className="sr-only">{title} port</span>
        <Input
          id={`${id}-port`}
          inputMode="numeric"
          value={String(value.port || "")}
          onChange={(e) =>
            onChange({ ...value, port: Number(e.target.value.replace(/\D/g, "").slice(0, 5)) || 0 })
          }
        />
      </label>
      <Select
        aria-label={`${title} security`}
        value={value.secure}
        onValueChange={(v) => onChange({ ...value, secure: v as Secure })}
        options={SECURE_OPTIONS}
        className="h-8 shadow-[inset_0_0_0_1px_var(--border)]"
      />
    </fieldset>
  );
}

/**
 * Adds an IMAP + SMTP mailbox. The server logs in to both with what's typed before saving, so
 * a typo shows up here, not as a failed sync later.
 */
export function ImapAccountForm({ onAdded }: { onAdded: () => void }) {
  const { toast } = useToast();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [presetId, setPresetId] = useState<string>("custom");
  const [touchedPreset, setTouchedPreset] = useState(false);
  const preset =
    IMAP_PRESETS.find((p) => p.id === presetId) ?? IMAP_PRESETS[IMAP_PRESETS.length - 1]!;
  const [imap, setImap] = useState(preset.imap);
  const [smtp, setSmtp] = useState(preset.smtp);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { address: useId(), password: useId(), name: useId(), user: useId() };

  const choose = (id: string) => {
    const next = IMAP_PRESETS.find((p) => p.id === id);
    if (!next) return;
    setPresetId(id);
    setImap(next.imap);
    setSmtp(next.smtp);
    if (id === "custom") setAdvanced(true);
  };

  const onAddress = (value: string) => {
    setAddress(value);
    // Until someone picks a provider themselves, follow the address.
    if (touchedPreset) return;
    const guess = presetFor(value);
    if (guess && guess.id !== presetId) choose(guess.id);
  };

  const validAddress = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address.trim());
  const ready =
    validAddress &&
    password.length > 0 &&
    !!imap.host &&
    !!smtp.host &&
    imap.port > 0 &&
    smtp.port > 0;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost("/api/mail/imap", {
        address: address.trim(),
        name: name.trim() || null,
        username: username.trim() || null,
        password,
        imap,
        smtp,
      });
      setPassword("");
      toast(`${address.trim()} is connected. Pulling in your mail…`, { tone: "success" });
      onAdded();
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "Couldn’t connect. Check the details and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1" htmlFor={ids.address}>
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Email address
          </span>
          <Input
            id={ids.address}
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={address}
            onChange={(e) => onAddress(e.target.value)}
            aria-invalid={address.length > 3 && !validAddress}
          />
        </label>
        <label className="flex flex-col gap-1" htmlFor={ids.name}>
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Name people see <span className="text-[var(--text-tertiary)]">(optional)</span>
          </span>
          <Input
            id={ids.name}
            placeholder="Ada Lovelace"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">Provider</span>
        <Select
          aria-label="Provider"
          value={presetId}
          onValueChange={(v) => {
            setTouchedPreset(true);
            choose(v);
          }}
          options={IMAP_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          className="h-8 w-full justify-between shadow-[inset_0_0_0_1px_var(--border)]"
        />
        {preset.hint ? (
          <p className="text-[12px] text-[var(--text-secondary)]">{preset.hint}</p>
        ) : null}
      </div>

      <label className="flex flex-col gap-1" htmlFor={ids.password}>
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">Password</span>
        <Input
          id={ids.password}
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <span className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)]">
          <Lock size={12} /> Stored encrypted, and only used to fetch and send your mail.
        </span>
      </label>

      <button
        type="button"
        className="self-start text-[12px] text-[var(--text-secondary)] underline-offset-2 hover:underline"
        onClick={() => setAdvanced((v) => !v)}
        aria-expanded={advanced}
      >
        {advanced ? "Hide server settings" : "Server settings"}
      </button>
      <div className={cn("flex flex-col gap-3", !advanced && "hidden")}>
        <label className="flex flex-col gap-1" htmlFor={ids.user}>
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Username <span className="text-[var(--text-tertiary)]">(if it isn’t your address)</span>
          </span>
          <Input
            id={ids.user}
            autoComplete="off"
            value={username}
            placeholder={address || "you@example.com"}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <ServerFields title="Incoming (IMAP)" value={imap} onChange={setImap} />
        <ServerFields title="Outgoing (SMTP)" value={smtp} onChange={setSmtp} />
      </div>

      {error ? (
        <p role="alert" className="text-[13px] text-[var(--danger-text)]">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!ready} loading={busy}>
          {busy ? "Checking…" : "Connect"}
        </Button>
      </div>
    </form>
  );
}
