"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch } from "@/lib/fetcher";
import {
  AVATAR_MAX_BYTES,
  BANNER_MAX_BYTES,
  BIO_MAX,
  EMPTY_LAYER,
  type MyProfile,
  PROFILE_IMAGE_TYPES,
  PROFILE_THEMES,
  PRONOUNS_MAX,
  type ProfileCard,
  type ProfileLayer,
  normaliseHex,
  readableOn,
  themeIdOf,
} from "@/lib/profile";
import { uploadFile } from "@/lib/upload";
import { useWorkspace } from "@/ui/app/providers";
import { SettingsRow, SettingsSection, SettingsSkeleton } from "@/ui/app/settings/primitives";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { useOptionalChat } from "@/ui/chat/store";
import { Check, ImagePlus, RotateCcw, SmilePlus, Trash2 } from "@/ui/icons";
import { Input, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { StatusLine } from "./bits";
import { ProfileCardView, forgetProfileCards } from "./profile-card";
import { openStatusDialog } from "./status-dialog";

type Scope = "workspace" | "base";

type Fields = { bio: string; pronouns: string; accent: string | null; accent2: string | null };

const fieldsOf = (l: ProfileLayer): Fields => ({
  bio: l.bio ?? "",
  pronouns: l.pronouns ?? "",
  accent: l.accent,
  accent2: l.accent2,
});

const sameFields = (a: Fields, b: Fields) =>
  a.bio === b.bio && a.pronouns === b.pronouns && a.accent === b.accent && a.accent2 === b.accent2;

const mediaSrc = (fileId: string) => `/api/profile-media/${fileId}`;

/** Your profile, with a live preview of the card people see. */
export function ProfileSettings() {
  const { user, workspace } = useWorkspace();
  const chat = useOptionalChat();
  const { toast } = useToast();
  const [data, setData] = useState<MyProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<Scope>("workspace");
  const [draft, setDraft] = useState<Fields>({
    bio: "",
    pronouns: "",
    accent: null,
    accent2: null,
  });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<"avatar" | "banner" | null>(null);
  const loaded = useRef<Scope | null>(null);

  const apply = (next: MyProfile) => {
    setData(next);
    forgetProfileCards();
    const me = chat?.people[user.id];
    chat?.learn({
      people: {
        [user.id]: {
          id: user.id,
          name: next.card.name,
          color: next.card.color,
          ...me,
          avatarUrl: next.card.avatarUrl,
          accent: next.card.accent,
          accent2: next.card.accent2,
          status: next.status,
        },
      },
    });
  };

  useEffect(() => {
    let live = true;
    apiGet<MyProfile>("/api/me/profile")
      .then((res) => {
        if (!live) return;
        apply(res);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const layer = data ? (scope === "base" ? data.base : data.workspace) : EMPTY_LAYER;
  // Switching tabs (or a save) starts the draft from what is stored for that tab.
  useEffect(() => {
    if (!data) return;
    setDraft(fieldsOf(scope === "base" ? data.base : data.workspace));
    loaded.current = scope;
  }, [scope, data]);

  const saved = fieldsOf(layer);
  const dirty = !!data && loaded.current === scope && !sameFields(draft, saved);

  const send = async (patch: Record<string, unknown>) => {
    const next = await apiPatch<MyProfile>("/api/me/profile", { scope, ...patch });
    apply(next);
    return next;
  };

  const save = async () => {
    setSaving(true);
    try {
      await send({
        bio: draft.bio.trim() || null,
        pronouns: draft.pronouns.trim() || null,
        accent: draft.accent,
        accent2: draft.accent2,
      });
      toast("Profile saved", { tone: "success" });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save your profile", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const upload = async (kind: "avatar" | "banner", file: File) => {
    const max = kind === "avatar" ? AVATAR_MAX_BYTES : BANNER_MAX_BYTES;
    if (!(PROFILE_IMAGE_TYPES as readonly string[]).includes(file.type))
      return void toast("Use a PNG, JPEG, WebP or GIF", { tone: "error" });
    if (file.size > max)
      return void toast(`Pick one under ${max / 1024 / 1024} MB`, { tone: "error" });
    setBusy(kind);
    try {
      const fileId = await uploadFile(file);
      await send({ [kind === "avatar" ? "avatarFileId" : "bannerFileId"]: fileId });
      toast(kind === "avatar" ? "Picture updated" : "Banner updated", { tone: "success" });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn’t upload that", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const removeMedia = async (kind: "avatar" | "banner") => {
    setBusy(kind);
    try {
      await send({ [kind === "avatar" ? "avatarFileId" : "bannerFileId"]: null });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t remove it", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  // What others will see: the stored layers, with the tab being edited replaced by the draft.
  const preview: ProfileCard | null = useMemo(() => {
    if (!data) return null;
    const base = scope === "base" ? draft : fieldsOf(data.base);
    const own = scope === "workspace" ? draft : fieldsOf(data.workspace);
    const colours = own.accent
      ? [own.accent, own.accent2 ?? own.accent]
      : [base.accent, base.accent2 ?? base.accent];
    return {
      ...data.card,
      bio: own.bio.trim() || base.bio.trim() || null,
      pronouns: own.pronouns.trim() || base.pronouns.trim() || null,
      accent: colours[0] ?? null,
      accent2: colours[1] ?? null,
    };
  }, [data, draft, scope]);

  if (failed)
    return (
      <SettingsSection title="Profile">
        <SettingsRow
          label="Couldn’t load your profile"
          control={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false);
                apiGet<MyProfile>("/api/me/profile")
                  .then(apply)
                  .catch(() => setFailed(true));
              }}
            >
              Try again
            </Button>
          }
        />
      </SettingsSection>
    );
  if (!data || !preview) return <SettingsSkeleton />;

  const myStatus = chat?.people[user.id]?.status ?? data.status;
  const themeId = themeIdOf(draft.accent, draft.accent2 ?? draft.accent);
  const inWorkspace = scope === "workspace";

  return (
    <div className="easel-pe">
      <div className="flex min-w-0 flex-col">
        <div
          className="easel-segmented mb-2 max-w-[360px]"
          style={{ gridTemplateColumns: "repeat(2, 1fr)" }}
          role="tablist"
          aria-label="Which profile"
        >
          {(
            [
              ["workspace", workspace.name.length > 16 ? "This workspace" : workspace.name],
              ["base", "All workspaces"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={scope === id}
              className={cn("easel-segmented-item", scope === id && "is-active")}
              onClick={() => setScope(id)}
            >
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
        <p className="mb-1 max-w-[460px] text-[13px] text-[var(--text-secondary)]">
          {inWorkspace
            ? "What you set here shows only in this workspace. Anything you leave empty uses your profile for all workspaces."
            : "Your starting point in every workspace. A workspace can override any of it."}
        </p>

        <SettingsSection title="Status">
          <SettingsRow
            label={
              myStatus && (myStatus.emoji || myStatus.text) ? (
                <StatusLine status={myStatus} />
              ) : (
                "No status"
              )
            }
            description="Shows beside your name in member lists, in every workspace."
            control={
              <Button variant="outline" size="sm" onClick={openStatusDialog}>
                <SmilePlus size={14} /> {myStatus ? "Edit status" : "Set a status"}
              </Button>
            }
          />
        </SettingsSection>

        <SettingsSection
          title="Picture and banner"
          description={
            inWorkspace
              ? "GIFs and animated WebP keep moving. They’re stored in this workspace and count toward its storage."
              : undefined
          }
        >
          {inWorkspace ? (
            <>
              <MediaRow
                label="Profile picture"
                hint={
                  data.fromDiscord
                    ? "Your Discord picture is used until you set one here."
                    : "Your usual picture is used until you set one here."
                }
                fileId={layer.avatarFileId}
                busy={busy === "avatar"}
                onPick={(f) => void upload("avatar", f)}
                onRemove={() => void removeMedia("avatar")}
                preview={
                  <Avatar
                    key={layer.avatarFileId ?? "none"}
                    name={data.card.name}
                    src={layer.avatarFileId ? mediaSrc(layer.avatarFileId) : data.card.avatarUrl}
                    userId={data.card.id}
                    size={56}
                  />
                }
              />
              <MediaRow
                label="Banner"
                hint="Wide pictures work best. It sits across the top of your profile card."
                fileId={layer.bannerFileId}
                busy={busy === "banner"}
                onPick={(f) => void upload("banner", f)}
                onRemove={() => void removeMedia("banner")}
                wide
                preview={
                  <span
                    className="easel-pe-media"
                    style={{
                      backgroundImage: layer.bannerFileId
                        ? `url(${mediaSrc(layer.bannerFileId)})`
                        : undefined,
                    }}
                  />
                }
              />
            </>
          ) : (
            <SettingsRow
              label="Set per workspace"
              description="Pictures and banners are stored in a workspace, so you add them from that workspace’s tab."
              control={
                <Button variant="outline" size="sm" onClick={() => setScope("workspace")}>
                  Go to {workspace.name.length > 14 ? "this workspace" : workspace.name}
                </Button>
              }
            />
          )}
        </SettingsSection>

        <SettingsSection title="About">
          <div className="flex flex-col gap-3 py-3" data-settings-row>
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-medium">Pronouns</span>
              <Input
                value={draft.pronouns}
                maxLength={PRONOUNS_MAX}
                placeholder={
                  inWorkspace && data.base.pronouns ? data.base.pronouns : "e.g. she/her, they/them"
                }
                onChange={(e) => setDraft({ ...draft, pronouns: e.target.value })}
                className="max-w-[260px]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between text-[13px] font-medium">
                About me
                <span className="text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
                  {[...draft.bio].length}/{BIO_MAX}
                </span>
              </span>
              <Textarea
                value={draft.bio}
                rows={4}
                maxLength={BIO_MAX * 2}
                placeholder={
                  inWorkspace && data.base.bio ? data.base.bio : "A line or two about you"
                }
                onChange={(e) => setDraft({ ...draft, bio: e.target.value })}
                className="resize-none"
              />
            </label>
          </div>
        </SettingsSection>

        <SettingsSection
          title="Colours"
          description="Tint your profile card, picture ring and badges. Easel keeps text readable whatever you pick."
        >
          <div className="flex flex-col gap-3 py-3" data-settings-row>
            <div className="easel-swatches">
              {PROFILE_THEMES.map((t) => {
                const active = themeId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    className={cn("easel-swatch", active && "is-active")}
                    style={{
                      background: `linear-gradient(135deg, ${t.accent}, ${t.accent2})`,
                      color: readableOn(t.accent),
                    }}
                    onClick={() => setDraft({ ...draft, accent: t.accent, accent2: t.accent2 })}
                  >
                    {active ? (
                      <span className="easel-swatch-check">
                        <Check size={11} />
                      </span>
                    ) : null}
                    {t.name}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ColourField
                label="Main"
                value={draft.accent}
                onChange={(accent) =>
                  setDraft({ ...draft, accent, accent2: accent ? (draft.accent2 ?? accent) : null })
                }
              />
              <ColourField
                label="Second"
                value={draft.accent2}
                disabled={!draft.accent}
                onChange={(accent2) => setDraft({ ...draft, accent2 })}
              />
              {draft.accent ? (
                <Button
                  variant="subtle"
                  size="sm"
                  onClick={() => setDraft({ ...draft, accent: null, accent2: null })}
                >
                  <RotateCcw size={13} /> {inWorkspace ? "Use my usual colours" : "No colours"}
                </Button>
              ) : null}
            </div>
          </div>
        </SettingsSection>

        <div
          className={cn(
            "sticky bottom-3 z-10 mt-2 flex items-center justify-end gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 transition-all duration-(--dur-panel) ease-(--ease-spatial)",
            dirty
              ? "translate-y-0 opacity-100 shadow-[var(--shadow-popover)]"
              : "pointer-events-none translate-y-2 opacity-0",
          )}
          aria-hidden={!dirty}
        >
          <span className="mr-auto text-[13px] text-[var(--text-secondary)]">Unsaved changes</span>
          <Button variant="subtle" size="sm" onClick={() => setDraft(saved)} disabled={saving}>
            Discard
          </Button>
          <Button variant="primary" size="sm" onClick={() => void save()} loading={saving}>
            Save changes
          </Button>
        </div>
      </div>

      <aside className="easel-pe-preview" aria-label="Preview">
        <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
          Preview
        </div>
        <div className="easel-pe-preview-card">
          <ProfileCardView card={preview} known={{ ...preview }} online self onEdit={undefined} />
        </div>
      </aside>
    </div>
  );
}

function MediaRow({
  label,
  hint,
  fileId,
  busy,
  onPick,
  onRemove,
  preview,
  wide,
}: {
  label: string;
  hint: string;
  fileId: string | null;
  busy: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
  preview: React.ReactNode;
  wide?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("flex gap-3 py-3", wide ? "flex-col" : "items-center")} data-settings-row>
      <div className={cn(wide && "w-full")}>{preview}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div>
          <div className="text-[14px] font-medium">{label}</div>
          <div className="text-[12px] text-[var(--text-secondary)]">{hint}</div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" loading={busy} onClick={() => input.current?.click()}>
            <ImagePlus size={14} /> {fileId ? "Change" : "Upload"}
          </Button>
          {fileId ? (
            <Button variant="subtle" size="sm" disabled={busy} onClick={onRemove}>
              <Trash2 size={14} /> Remove
            </Button>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          accept={PROFILE_IMAGE_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onPick(file);
          }}
        />
      </div>
    </div>
  );
}

function ColourField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string | null;
  onChange: (hex: string | null) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  return (
    <label className={cn("flex items-center gap-2 text-[13px]", disabled && "opacity-50")}>
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span className="easel-colour-input">
        <input
          type="color"
          value={value ?? "#888888"}
          disabled={disabled}
          aria-label={`${label} colour`}
          onChange={(e) => onChange(normaliseHex(e.target.value))}
        />
        <input
          type="text"
          value={text}
          disabled={disabled}
          placeholder="#rrggbb"
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} colour, as a hex code`}
          onChange={(e) => {
            setText(e.target.value);
            const hex = normaliseHex(e.target.value);
            if (hex) onChange(hex);
            else if (!e.target.value.trim()) onChange(null);
          }}
          onBlur={() => setText(value ?? "")}
        />
      </span>
    </label>
  );
}
