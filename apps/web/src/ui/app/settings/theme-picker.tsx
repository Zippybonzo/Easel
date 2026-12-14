"use client";

import { cn } from "@/lib/cn";
import {
  CHRISTMAS_ENDS_MS,
  CUSTOM_PREFIX,
  type CustomTheme,
  MAX_CUSTOM_THEMES,
  THEME_PRESETS,
  customThemeVars,
  newThemeId,
  parseHex,
  themeIssues,
} from "@/lib/themes";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Check, Pencil, Plus, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { type Theme, useTheme } from "../providers";

type Swatch = { bg: string; sidebar: string; text: string; accent: string };

const FIXED: Record<"light" | "dark" | "amoled" | "christmas", Swatch> = {
  light: { bg: "#ffffff", sidebar: "#f7f7f5", text: "#37352f", accent: "#2383e2" },
  dark: { bg: "#191919", sidebar: "#202020", text: "#e6e6e6", accent: "#2383e2" },
  amoled: { bg: "#000000", sidebar: "#0a0a0a", text: "#e6e6e6", accent: "#2383e2" },
  christmas: { bg: "#0f2219", sidebar: "#0b1a13", text: "#fff8ee", accent: "#ec545c" },
};

/** A fixed-colour miniature of the app, so every option previews itself whichever theme is on. */
function Preview({ swatch, split }: { swatch?: Swatch; split?: boolean }) {
  if (split) {
    return (
      <span aria-hidden className="relative block h-full w-full overflow-hidden">
        <span className="absolute inset-0" style={{ background: FIXED.light.bg }} />
        <span
          className="absolute inset-0"
          style={{ background: FIXED.dark.bg, clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }}
        />
        <span
          className="absolute left-[10%] top-[18%] h-[10%] w-[40%] rounded-full"
          style={{ background: FIXED.light.text, opacity: 0.7 }}
        />
        <span
          className="absolute bottom-[18%] right-[10%] h-[10%] w-[40%] rounded-full"
          style={{ background: FIXED.dark.text, opacity: 0.7 }}
        />
      </span>
    );
  }
  const s = swatch ?? FIXED.light;
  return (
    <span aria-hidden className="flex h-full w-full" style={{ background: s.bg }}>
      <span className="h-full w-[28%]" style={{ background: s.sidebar }} />
      <span className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
        <span className="h-1.5 w-[70%] rounded-full" style={{ background: s.text, opacity: 0.8 }} />
        <span
          className="h-1.5 w-[45%] rounded-full"
          style={{ background: s.text, opacity: 0.35 }}
        />
        <span className="h-2 w-5 rounded-[3px]" style={{ background: s.accent }} />
      </span>
    </span>
  );
}

function Card({
  selected,
  label,
  note,
  onSelect,
  children,
  actions,
}: {
  selected: boolean;
  label: string;
  note?: string;
  onSelect: () => void;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="group relative">
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className={cn(
          "easel-press block w-full rounded-[10px] p-1 text-left outline-none transition-shadow duration-[var(--dur-fade)]",
          "focus-visible:shadow-[var(--shadow-focus)]",
          selected
            ? "shadow-[inset_0_0_0_2px_var(--accent)]"
            : "shadow-[inset_0_0_0_1px_var(--border-strong)] hover:shadow-[inset_0_0_0_1px_var(--text-tertiary)]",
        )}
      >
        <span className="block h-[64px] overflow-hidden rounded-[7px] shadow-[inset_0_0_0_1px_rgba(128,128,128,0.25)]">
          {children}
        </span>
        <span className="flex items-center gap-1 px-1.5 pb-1 pt-1.5 text-[13px] font-medium">
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {selected ? <Check size={13} className="shrink-0 text-[var(--accent-text)]" /> : null}
        </span>
        {note ? (
          <span className="block px-1.5 pb-1 text-[11px] leading-[14px] text-[var(--text-secondary)]">
            {note}
          </span>
        ) : null}
      </button>
      {actions}
    </div>
  );
}

const dayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function ThemePicker() {
  const { preference, setTheme, customThemes, deleteCustomTheme, christmasAvailable } = useTheme();
  const [editing, setEditing] = useState<CustomTheme | "new" | null>(null);
  const { toast } = useToast();

  const choose = (t: Theme) => {
    if (t !== preference) setTheme(t);
  };

  return (
    <>
      <div
        role="radiogroup"
        aria-label="Theme"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4"
      >
        <Card
          label="System"
          note="Matches your device"
          selected={preference === "system"}
          onSelect={() => choose("system")}
        >
          <Preview split />
        </Card>
        <Card label="Light" selected={preference === "light"} onSelect={() => choose("light")}>
          <Preview swatch={FIXED.light} />
        </Card>
        <Card label="Dark" selected={preference === "dark"} onSelect={() => choose("dark")}>
          <Preview swatch={FIXED.dark} />
        </Card>
        <Card
          label="AMOLED"
          note="True black"
          selected={preference === "amoled"}
          onSelect={() => choose("amoled")}
        >
          <Preview swatch={FIXED.amoled} />
        </Card>
        {christmasAvailable ? (
          <Card
            label="Christmas"
            note={`Until ${dayFormat.format(new Date(CHRISTMAS_ENDS_MS - 1))}`}
            selected={preference === "christmas"}
            onSelect={() => choose("christmas")}
          >
            <Preview swatch={FIXED.christmas} />
          </Card>
        ) : null}
        {customThemes.map((t) => {
          const value = `${CUSTOM_PREFIX}${t.id}` as Theme;
          return (
            <Card
              key={t.id}
              label={t.name}
              note="Custom"
              selected={preference === value}
              onSelect={() => choose(value)}
              actions={
                <span className="easel-hover-reveal absolute right-2 top-2 flex gap-1">
                  <button
                    type="button"
                    aria-label={`Edit ${t.name}`}
                    onClick={() => setEditing(t)}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--bg-primary)] text-[var(--text-secondary)] shadow-[var(--shadow-popover)] hover:text-[var(--text-primary)]"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${t.name}`}
                    onClick={() => {
                      deleteCustomTheme(t.id);
                      toast(`Deleted “${t.name}”`);
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--bg-primary)] text-[var(--danger-text)] shadow-[var(--shadow-popover)]"
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              }
            >
              <Preview swatch={t} />
            </Card>
          );
        })}
        {customThemes.length < MAX_CUSTOM_THEMES ? (
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="easel-press flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            <Plus size={16} />
            Create theme
          </button>
        ) : null}
      </div>
      {editing ? (
        <ThemeEditor theme={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}

const FIELDS = [
  { key: "bg", label: "Page" },
  { key: "sidebar", label: "Sidebar" },
  { key: "text", label: "Text" },
  { key: "accent", label: "Accent" },
] as const;

function ColourField({
  label,
  value,
  onChange,
  invalid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid: boolean;
}) {
  const valid = parseHex(value) !== null;
  return (
    <div>
      <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
        {label}
        <span className="mt-1 flex items-center gap-2">
          <input
            type="color"
            aria-label={`${label} colour`}
            value={valid ? value : "#000000"}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 w-9 shrink-0 cursor-pointer rounded-[6px] border-0 bg-transparent p-0"
          />
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value.trim())}
            spellCheck={false}
            maxLength={7}
            aria-invalid={invalid || !valid}
            className={cn(
              "font-mono",
              (invalid || !valid) && "shadow-[inset_0_0_0_1px_var(--danger)]",
            )}
          />
        </span>
      </label>
    </div>
  );
}

function ThemeEditor({ theme, onClose }: { theme: CustomTheme | null; onClose: () => void }) {
  const { saveCustomTheme, setTheme, customThemes } = useTheme();
  const { toast } = useToast();
  const [draft, setDraft] = useState<CustomTheme>(
    theme ?? { ...THEME_PRESETS[0], id: newThemeId(), name: "" },
  );
  const set = <K extends keyof CustomTheme>(key: K, value: CustomTheme[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const issues = themeIssues(draft);
  const valid =
    parseHex(draft.bg) && parseHex(draft.sidebar) && parseHex(draft.text) && parseHex(draft.accent);
  const vars = valid ? customThemeVars(draft) : null;
  const colourIssue = (field: string) => issues.some((i) => i.field === field);
  const textIssue = issues.find((i) => i.field === "text" && valid);

  const save = () => {
    if (issues.length) return;
    saveCustomTheme({ ...draft, name: draft.name.trim().slice(0, 30) });
    // A theme just made is one the person wants to see.
    if (!theme) setTheme(`${CUSTOM_PREFIX}${draft.id}` as Theme);
    toast(theme ? `Saved “${draft.name.trim()}”` : `“${draft.name.trim()}” is on`);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent maxWidth={560}>
        <DialogHeader
          title={theme ? "Edit theme" : "Create a theme"}
          description="Pick four colours. Hover states, borders and the rest follow from them."
        />
        <DialogBody className="space-y-4">
          <div>
            <label
              htmlFor="theme-name"
              className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]"
            >
              Name
            </label>
            <Input
              id="theme-name"
              value={draft.name}
              maxLength={30}
              placeholder="My theme"
              onChange={(e) => set("name", e.target.value)}
              autoFocus
            />
          </div>

          <div>
            <div className="mb-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
              Start from
            </div>
            <div className="flex flex-wrap gap-1.5">
              {THEME_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, ...p, name: d.name || p.name }))}
                  className="easel-press flex items-center gap-1.5 rounded-full py-1 pl-1.5 pr-2.5 text-[12px] shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)]"
                >
                  <span
                    aria-hidden
                    className="h-3.5 w-3.5 rounded-full shadow-[inset_0_0_0_1px_rgba(128,128,128,0.4)]"
                    style={{ background: `linear-gradient(135deg, ${p.bg} 50%, ${p.accent} 50%)` }}
                  />
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {FIELDS.map((f) => (
              <ColourField
                key={f.key}
                label={f.label}
                value={draft[f.key]}
                onChange={(v) => set(f.key, v)}
                invalid={f.key === "text" && !!textIssue}
              />
            ))}
          </div>

          <div role="radiogroup" aria-label="Built on" className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Built on</span>
            {(["light", "dark"] as const).map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={draft.base === b}
                onClick={() => set("base", b)}
                className={cn(
                  "easel-press rounded-full px-3 py-1 text-[12px] capitalize",
                  draft.base === b
                    ? "bg-[var(--accent-bg)] text-[var(--accent-text)] shadow-[inset_0_0_0_1px_var(--accent)]"
                    : "shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)]",
                )}
              >
                {b}
              </button>
            ))}
            <span className="text-[12px] text-[var(--text-tertiary)]">
              Sets scrollbars, form controls and the editor.
            </span>
          </div>

          {textIssue ? (
            <p role="alert" className="text-[13px] text-[var(--danger-text)]">
              {textIssue.message}
            </p>
          ) : null}
          {!valid ? (
            <p role="alert" className="text-[13px] text-[var(--danger-text)]">
              Colours need to look like #1a1b26.
            </p>
          ) : null}

          {vars ? (
            <div
              aria-hidden
              className="flex h-[120px] overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--border-strong)]"
              style={{
                ...(vars as React.CSSProperties),
                background: "var(--bg-primary)",
                color: "var(--text-primary)",
              }}
            >
              <div
                className="flex w-[30%] flex-col gap-1.5 p-3 text-[12px]"
                style={{ background: "var(--bg-sidebar)", color: "var(--sidebar-text)" }}
              >
                <span
                  className="rounded-[5px] px-1.5 py-0.5"
                  style={{ background: "var(--sidebar-active)" }}
                >
                  Home
                </span>
                <span className="px-1.5 py-0.5">Notes</span>
                <span className="px-1.5 py-0.5">Tasks</span>
              </div>
              <div className="flex flex-1 flex-col justify-center gap-1.5 p-4">
                <span className="text-[16px] font-semibold">Welcome back</span>
                <span className="text-[13px]" style={{ color: "var(--text-secondary)" }}>
                  Notes, docs and tasks in one{" "}
                  <span style={{ color: "var(--accent-text)" }}>place</span>.
                </span>
                <span
                  className="mt-1 w-fit rounded-[6px] px-2.5 py-1 text-[12px] font-medium text-white"
                  style={{ background: "var(--accent-fill)" }}
                >
                  New page
                </span>
              </div>
            </div>
          ) : null}
          {customThemes.length >= MAX_CUSTOM_THEMES && !theme ? (
            <p className="text-[12px] text-[var(--text-secondary)]">
              You can keep {MAX_CUSTOM_THEMES} themes. Delete one to make another.
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={issues.length > 0 || (!theme && customThemes.length >= MAX_CUSTOM_THEMES)}
            onClick={save}
          >
            {theme ? "Save" : "Create and use"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
