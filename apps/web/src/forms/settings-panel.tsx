"use client";

import type { PropertyDTO } from "@/database/types";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { GRADIENTS } from "@/ui/gradients";
import { ImagePlus, SmilePlus } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useState } from "react";
import { PANEL_LABEL_CLASS, PANEL_SELECT_BOX, PANEL_SELECT_CLASS } from "./rule-editor";
import { isHttpsUrl } from "./sections";

export type FormSettingsValue = Record<string, any>;

type Change = (settings: FormSettingsValue) => Promise<void>;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
      <h3 className={PANEL_LABEL_CLASS}>{title}</h3>
      {children}
    </section>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-7 items-center justify-between gap-3 text-[14px]">
      <span className="flex min-w-0 flex-col">
        {label}
        {hint ? (
          <span className="text-[12px] leading-[16px] text-[var(--text-tertiary)]">{hint}</span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center">{children}</span>
    </label>
  );
}

const toLocalInput = (iso?: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function FormHeaderEditor({
  settings,
  onChange,
}: {
  settings: FormSettingsValue;
  onChange: Change;
}) {
  const [coverUrl, setCoverUrl] = useState("");
  const cover = settings.coverJson;
  const description = Array.isArray(settings.description)
    ? settings.description.map((n: any) => n?.text ?? "").join("")
    : String(settings.description ?? "");

  return (
    <div className="mb-3 flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="subtle" className="data-[state=open]:bg-[var(--bg-hover)]">
              {settings.iconJson ? (
                <PageIcon icon={settings.iconJson} size={14} fallback={false} />
              ) : (
                <SmilePlus size={14} aria-hidden />
              )}
              {settings.iconJson ? "Change icon" : "Add icon"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0">
            <IconPicker
              value={settings.iconJson}
              allowedTabs={["Emoji"]}
              onChange={(icon) => void onChange({ iconJson: icon })}
              onRemove={() => void onChange({ iconJson: null })}
            />
          </PopoverContent>
        </Popover>
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="subtle" className="data-[state=open]:bg-[var(--bg-hover)]">
              <ImagePlus size={14} aria-hidden />
              {cover ? "Change cover" : "Add cover"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[300px] p-3">
            <div className="grid grid-cols-4 gap-2">
              {GRADIENTS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  title={g.name}
                  aria-label={`${g.name} gradient`}
                  aria-pressed={cover?.type === "gradient" && cover.id === g.id}
                  onClick={() =>
                    void onChange({ coverJson: { type: "gradient", id: g.id, position: 50 } })
                  }
                  className="easel-press h-10 rounded-[6px] hover:opacity-85 aria-pressed:shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--accent)]"
                  style={{ background: g.css }}
                />
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Input
                placeholder="Paste an https image link"
                aria-label="Cover image link"
                inputMode="url"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
              />
              <Button
                variant="outline"
                className="shrink-0"
                disabled={!isHttpsUrl(coverUrl)}
                onClick={() =>
                  void onChange({
                    coverJson: { type: "external", url: coverUrl.trim(), position: 50 },
                  })
                }
              >
                Use image
              </Button>
            </div>
            {cover ? (
              <Button
                size="sm"
                variant="subtle"
                className="-ml-1 mt-2"
                onClick={() => void onChange({ coverJson: null })}
              >
                Remove cover
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
      <input
        data-bare
        aria-label="Form title"
        className="w-full bg-transparent text-[30px] font-semibold leading-[1.2] tracking-[-0.01em] outline-none placeholder:text-[var(--text-quaternary)]"
        placeholder="Form title"
        defaultValue={settings.title ?? ""}
        onBlur={(e) => void onChange({ title: e.target.value })}
      />
      <Textarea
        rows={2}
        placeholder="Add a description for respondents"
        aria-label="Form description"
        defaultValue={description}
        className="resize-none"
        onBlur={(e) =>
          void onChange({
            description: e.target.value ? [{ type: "text", text: e.target.value, styles: {} }] : [],
          })
        }
      />
    </div>
  );
}

export function FormSettingsPanel({
  settings,
  properties,
  onChange,
}: {
  settings: FormSettingsValue;
  properties: PropertyDTO[];
  onChange: Change;
}) {
  const s = settings;
  const workspaceOnly = !!s.requireLogin;
  const redirectInvalid =
    s.confirmationType === "redirect" && !!s.redirectUrl && !isHttpsUrl(s.redirectUrl);

  return (
    <div className="flex flex-col gap-3">
      <Section title="Access">
        <Select
          className={PANEL_SELECT_CLASS}
          value={workspaceOnly ? "workspace" : "link"}
          onValueChange={(value) =>
            onChange({
              requireLogin: value === "workspace",
              ...(value === "link" ? { anonymousResponses: false } : {}),
            })
          }
          options={[
            { value: "link", label: "Anyone with the link" },
            { value: "workspace", label: "Anyone in the workspace" },
          ]}
        />
        {workspaceOnly ? (
          <>
            <Row label="Anonymous responses" hint="Hide who submitted each response">
              <Switch
                checked={!!s.anonymousResponses}
                onCheckedChange={(v) =>
                  onChange({
                    anonymousResponses: v,
                    ...(v ? { onePerUser: false, submitterPropertyId: "" } : {}),
                  })
                }
              />
            </Row>
            <Row label="One response per person">
              <Switch
                checked={!!s.onePerUser}
                disabled={!!s.anonymousResponses}
                onCheckedChange={(v) => onChange({ onePerUser: v })}
              />
            </Row>
            {!s.anonymousResponses ? (
              <Row label="Record the responder in">
                <Select
                  className={`${PANEL_SELECT_BOX} max-w-[150px]`}
                  value={s.submitterPropertyId ?? ""}
                  onValueChange={(submitterPropertyId) => onChange({ submitterPropertyId })}
                  placeholder="Do not record"
                  options={[
                    { value: "", label: "Do not record" },
                    ...properties
                      .filter((p) => p.type === "person")
                      .map((p) => ({ value: p.id, label: p.name })),
                  ]}
                />
              </Row>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-[12px] text-[var(--text-tertiary)]">
              Person and file questions only appear on forms limited to the workspace.
            </p>
            <Row label="Spam trap" hint="Hidden field that bots fill in">
              <Switch
                checked={s.honeypot !== false}
                onCheckedChange={(v) => onChange({ honeypot: v })}
              />
            </Row>
            <Row label="Minimum fill time" hint="Seconds before a response is accepted">
              <Input
                type="number"
                min={0}
                max={600}
                className="w-16 tabular-nums"
                defaultValue={s.minFillSeconds ?? ""}
                onBlur={(e) =>
                  onChange({
                    minFillSeconds: e.target.value
                      ? Math.min(600, Math.max(0, Math.floor(Number(e.target.value))))
                      : null,
                  })
                }
              />
            </Row>
          </>
        )}
      </Section>

      <Section title="Availability">
        <Row label="Accepting responses">
          <Switch
            checked={s.accepting !== false}
            onCheckedChange={(v) => onChange({ accepting: v })}
          />
        </Row>
        <Row label="Close on">
          <Input
            type="datetime-local"
            className="w-[176px]"
            defaultValue={toLocalInput(s.closesAt)}
            onBlur={(e) =>
              onChange({
                closesAt: e.target.value ? new Date(e.target.value).toISOString() : null,
              })
            }
          />
        </Row>
        <Row label="Response limit">
          <Input
            type="number"
            min={0}
            placeholder="No limit"
            className="w-24 tabular-nums"
            defaultValue={s.responseLimit ?? ""}
            onBlur={(e) =>
              onChange({ responseLimit: e.target.value ? Number(e.target.value) : null })
            }
          />
        </Row>
      </Section>

      <Section title="After submitting">
        <Input
          placeholder="Submit button label"
          aria-label="Submit button label"
          defaultValue={s.submitLabel ?? "Submit"}
          onBlur={(e) => onChange({ submitLabel: e.target.value })}
        />
        <Select
          className={PANEL_SELECT_CLASS}
          value={s.confirmationType ?? "message"}
          onValueChange={(confirmationType) => onChange({ confirmationType })}
          options={[
            { value: "message", label: "Show a thank-you message" },
            { value: "redirect", label: "Redirect to a URL" },
          ]}
        />
        {s.confirmationType === "redirect" ? (
          <>
            <Input
              placeholder="https://example.com/thanks"
              aria-label="Redirect URL"
              inputMode="url"
              aria-invalid={redirectInvalid || undefined}
              defaultValue={s.redirectUrl ?? ""}
              onBlur={(e) => onChange({ redirectUrl: e.target.value })}
            />
            {redirectInvalid ? (
              <p role="alert" className="text-[12px] leading-[16px] text-[var(--danger-text)]">
                The link must start with https://
              </p>
            ) : null}
          </>
        ) : (
          <Textarea
            rows={2}
            placeholder="Thanks — your response has been recorded."
            aria-label="Thank-you message"
            defaultValue={s.confirmationMessage ?? ""}
            onBlur={(e) => onChange({ confirmationMessage: e.target.value })}
          />
        )}
        <Row label="Allow another response">
          <Switch
            checked={s.allowAnother !== false}
            onCheckedChange={(v) => onChange({ allowAnother: v })}
          />
        </Row>
      </Section>

      <Section title="Notifications">
        <Row label="Notify in app">
          <Switch
            checked={s.notifyInApp !== false}
            onCheckedChange={(v) => onChange({ notifyInApp: v })}
          />
        </Row>
        <Row label="Notify on Discord">
          <Switch
            checked={!!s.notifyDiscord}
            onCheckedChange={(v) => onChange({ notifyDiscord: v })}
          />
        </Row>
      </Section>
    </div>
  );
}
