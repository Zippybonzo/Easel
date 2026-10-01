"use client";

import type { PropertyDTO } from "@/database/types";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { GRADIENTS } from "@/ui/gradients";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { ImagePlus, SmilePlus } from "lucide-react";
import { useState } from "react";
import { isHttpsUrl } from "./sections";

export type FormSettingsValue = Record<string, any>;

type Change = (settings: FormSettingsValue) => Promise<void>;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
        {title}
      </div>
      {children}
    </div>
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
    <label className="flex items-center justify-between gap-3 text-[13px]">
      <span className="flex flex-col">
        {label}
        {hint ? <span className="text-[12px] text-[var(--text-tertiary)]">{hint}</span> : null}
      </span>
      {children}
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
            <Button size="sm" variant="subtle">
              {settings.iconJson ? (
                <PageIcon icon={settings.iconJson} size={14} fallback={false} />
              ) : (
                <SmilePlus size={14} />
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
            <Button size="sm" variant="subtle">
              <ImagePlus size={14} />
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
                  onClick={() =>
                    void onChange({ coverJson: { type: "gradient", id: g.id, position: 50 } })
                  }
                  className="h-10 rounded-[8px] transition-transform hover:scale-[1.04]"
                  style={{ background: g.css }}
                />
              ))}
            </div>
            <div className="mt-3 flex gap-1">
              <Input
                placeholder="https://… image link"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!isHttpsUrl(coverUrl)}
                onClick={() =>
                  void onChange({
                    coverJson: { type: "external", url: coverUrl.trim(), position: 50 },
                  })
                }
              >
                Use
              </Button>
            </div>
            {cover ? (
              <Button
                size="sm"
                variant="subtle"
                className="mt-2"
                onClick={() => void onChange({ coverJson: null })}
              >
                Remove cover
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
      <input
        className="w-full bg-transparent text-[30px] font-bold leading-tight outline-none placeholder:text-[var(--text-quaternary)]"
        placeholder="Form title"
        defaultValue={settings.title ?? ""}
        onBlur={(e) => void onChange({ title: e.target.value })}
      />
      <Textarea
        rows={2}
        placeholder="Add a description for respondents"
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
    <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
      <Section title="Access">
        <Select
          className="w-full border border-[var(--border-strong)]"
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
              <Select
                className="w-full border border-[var(--border-strong)]"
                value={s.submitterPropertyId ?? ""}
                onValueChange={(submitterPropertyId) => onChange({ submitterPropertyId })}
                placeholder="Record the responder in…"
                options={[
                  { value: "", label: "Do not record" },
                  ...properties
                    .filter((p) => p.type === "person")
                    .map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            ) : null}
          </>
        ) : (
          <>
            <p className="text-[12px] text-[var(--text-tertiary)]">
              Person and file questions are only shown to signed-in workspace forms.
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
                className="w-16"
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
            className="w-20"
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
          defaultValue={s.submitLabel ?? "Submit"}
          onBlur={(e) => onChange({ submitLabel: e.target.value })}
        />
        <Select
          className="w-full border border-[var(--border-strong)]"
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
              placeholder="https://…"
              defaultValue={s.redirectUrl ?? ""}
              onBlur={(e) => onChange({ redirectUrl: e.target.value })}
            />
            {redirectInvalid ? (
              <p className="text-[12px] text-[var(--danger)]">Redirects must use https.</p>
            ) : null}
          </>
        ) : (
          <Textarea
            rows={2}
            placeholder="Thanks — your response has been recorded."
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
