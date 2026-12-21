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
import { Button } from "@/ui/button";
import { useOptionalChat } from "@/ui/chat/store";
import { Check, ImagePlus, RotateCcw, Shuffle, SmilePlus } from "@/ui/icons";
import { Input, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { StatusLine } from "./bits";
import { CropDialog } from "./crop-dialog";
import { ProfileCardView, forgetProfileCards } from "./profile-card";
import { openStatusDialog } from "./status-dialog-host";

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

const PRONOUN_SUGGESTIONS = ["she/her", "he/him", "they/them"];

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

  const [cropping, setCropping] = useState<{ kind: "avatar" | "banner"; file: File } | null>(null);

  /** A picked picture is cropped first; only the cropped result is uploaded. */
  const pick = (kind: "avatar" | "banner", file: File) => {
    if (!(PROFILE_IMAGE_TYPES as readonly string[]).includes(file.type))
      return void toast("Use a PNG, JPEG, WebP or GIF", { tone: "error" });
    setCropping({ kind, file });
  };

  const upload = async (kind: "avatar" | "banner", file: File) => {
    const max = kind === "avatar" ? AVATAR_MAX_BYTES : BANNER_MAX_BYTES;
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
    <div className="flex flex-col">
      <CropDialog
        file={cropping?.file ?? null}
        kind={cropping?.kind ?? "avatar"}
        onCancel={() => setCropping(null)}
        onDone={(cropped) => {
          const kind = cropping?.kind;
          setCropping(null);
          if (kind) void upload(kind, cropped);
        }}
      />
      <div
        className="easel-segmented mb-2 max-w-[360px]"
        style={{ gridTemplateColumns: "repeat(2, 1fr)" }}
        role="tablist"
        aria-label="Which profile"
      >
        {(
          [
            ["workspace", "This workspace"],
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
      <p className="mb-4 max-w-[560px] text-[13px] text-[var(--text-secondary)]">
        {inWorkspace
          ? "This shows only in this workspace; anything you leave empty uses your profile for all workspaces. Change the banner or picture right on the card, or drop an image on the banner."
          : "Your starting point in every workspace. A workspace can override any of it."}
      </p>
      <div className="easel-pe">
        <div className="flex min-w-0 flex-col">
          {inWorkspace ? null : (
            <SettingsSection title="Picture and banner">
              <SettingsRow
                label="Set per workspace"
                description="Pictures and banners are stored in a workspace, so you add them from that workspace’s tab."
                control={
                  <Button variant="outline" size="sm" onClick={() => setScope("workspace")}>
                    Go to {workspace.name.length > 14 ? "this workspace" : workspace.name}
                  </Button>
                }
              />
            </SettingsSection>
          )}

          <SettingsSection title="About">
            <div className="flex flex-col gap-3 py-3" data-settings-row>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-medium">Pronouns</span>
                <Input
                  value={draft.pronouns}
                  maxLength={PRONOUNS_MAX}
                  placeholder={
                    inWorkspace && data.base.pronouns
                      ? data.base.pronouns
                      : "e.g. she/her, they/them"
                  }
                  onChange={(e) => setDraft({ ...draft, pronouns: e.target.value })}
                  className="max-w-[260px]"
                />
                <span className="flex flex-wrap gap-1.5">
                  {PRONOUN_SUGGESTIONS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={draft.pronouns === p}
                      className={cn("easel-status-chip", draft.pronouns === p && "is-active")}
                      onClick={() =>
                        setDraft({ ...draft, pronouns: draft.pronouns === p ? "" : p })
                      }
                    >
                      {p}
                    </button>
                  ))}
                </span>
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
              <div className="easel-pe-themes">
                {PROFILE_THEMES.map((t) => {
                  const active = themeId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={active}
                      className={cn("easel-pe-theme", active && "is-active")}
                      style={{
                        background: `linear-gradient(135deg, ${t.accent}, ${t.accent2})`,
                        color: readableOn(t.accent),
                      }}
                      onClick={() => setDraft({ ...draft, accent: t.accent, accent2: t.accent2 })}
                    >
                      {active ? (
                        <span className="easel-pe-theme-check">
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
                    setDraft({
                      ...draft,
                      accent,
                      accent2: accent ? (draft.accent2 ?? accent) : null,
                    })
                  }
                />
                <ColourField
                  label="Second"
                  value={draft.accent2}
                  disabled={!draft.accent}
                  onChange={(accent2) => setDraft({ ...draft, accent2 })}
                />
                <Button
                  variant="subtle"
                  size="sm"
                  onClick={() => {
                    const pick = PROFILE_THEMES.filter((t) => t.id !== themeId);
                    const t = pick[Math.floor(Math.random() * pick.length)]!;
                    setDraft({ ...draft, accent: t.accent, accent2: t.accent2 });
                  }}
                >
                  <Shuffle size={13} /> Surprise me
                </Button>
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
            inert={!dirty}
          >
            <span className="mr-auto text-[13px] text-[var(--text-secondary)]">
              Unsaved changes
            </span>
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
            <ProfileCardView
              card={preview}
              known={{ ...preview }}
              online
              self
              onEdit={undefined}
              media={
                inWorkspace
                  ? {
                      onPick: pick,
                      onRemove: (kind) => void removeMedia(kind),
                      busy,
                      hasBanner: !!layer.bannerFileId,
                      hasAvatar: !!layer.avatarFileId,
                      accept: PROFILE_IMAGE_TYPES.join(","),
                    }
                  : undefined
              }
            />
          </div>
        </aside>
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
          data-bare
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
