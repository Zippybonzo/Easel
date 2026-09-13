"use client";

import type { DatabaseStore } from "@/database/store";
import type { PropertyDTO } from "@/database/types";
import { debounce } from "@/lib/debounce";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { BarChart3, Copy, Eye, Loader2, Plus, Settings2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { QuestionBlock } from "./question-block";
import { FormResponses } from "./responses";
import { FormRuntime } from "./runtime";
import { FormSchemaProvider } from "./schema-context";

const builderSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    image: defaultBlockSpecs.image,
    question: QuestionBlock(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs },
});

type FormDTO = {
  viewId: string;
  databaseId: string;
  document: any[];
  settings: any;
  publicToken: string;
  properties: PropertyDTO[];
};

export function FormBuilder({ viewId, store }: { viewId: string; store: DatabaseStore }) {
  const { toast } = useToast();
  const [form, setForm] = useState<FormDTO | null>(null);
  const [tab, setTab] = useState<"build" | "preview" | "responses">("build");

  useEffect(() => {
    apiGet<FormDTO>(`/api/forms/${viewId}`)
      .then(setForm)
      .catch(() => setForm(null));
  }, [viewId]);

  const save = useMemo(
    () =>
      debounce(async (document: any[]) => {
        await apiPatch(`/api/forms/${viewId}`, { document });
      }, 800),
    [viewId],
  );

  if (!form) return <Skeleton className="h-64 w-full" />;

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex items-center gap-1">
        {(["build", "preview", "responses"] as const).map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setTab(t)}
            className={`h-7 rounded-[4px] px-2 text-[14px] capitalize transition-colors ${
              tab === t
                ? "bg-[var(--bg-hover)] font-medium"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {t}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="subtle"
            onClick={() => {
              navigator.clipboard.writeText(`${location.origin}/f/${form.publicToken}`);
              toast("Form link copied");
            }}
          >
            <Copy size={14} /> Share
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="subtle">
                <Settings2 size={14} /> Settings
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[320px] p-3">
              <FormSettings
                form={form}
                onChange={async (settings) => {
                  const next = await apiPatch<FormDTO>(`/api/forms/${viewId}`, { settings });
                  setForm(next);
                }}
              />
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {tab === "build" ? (
        <BuilderCanvas form={form} store={store} onDocumentChange={save} />
      ) : tab === "preview" ? (
        <div className="rounded-[8px] border border-[var(--border)] p-6">
          <FormRuntime form={form} preview />
        </div>
      ) : (
        <FormResponses viewId={viewId} />
      )}
    </div>
  );
}

function BuilderCanvas({
  form,
  store,
  onDocumentChange,
}: {
  form: FormDTO;
  store: DatabaseStore;
  onDocumentChange: (doc: any[]) => void;
}) {
  const editor = useCreateBlockNote(
    {
      schema: builderSchema,
      initialContent: form.document?.length
        ? form.document
        : [{ type: "heading", props: { level: 1 }, content: form.settings.title ?? "Form" }],
    },
    [form.viewId],
  );

  const questions = useMemo(
    () =>
      (form.document ?? [])
        .filter((b: any) => b.type === "question")
        .map((b: any) => ({
          id: b.id,
          label: (b.content ?? []).map((c: any) => c.text ?? "").join("") || "Question",
        })),
    [form.document],
  );

  const addQuestion = async (propertyId?: string) => {
    let targetId = propertyId;
    if (!targetId) {
      const created = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${form.databaseId}/properties`,
        { name: "Question", type: "text" },
      );
      targetId = created.property.id;
      store.refresh();
    }
    const last = editor.document[editor.document.length - 1];
    editor.insertBlocks(
      [{ type: "question", props: { propertyId: targetId, required: false }, content: [] } as any],
      last,
      "after",
    );
  };

  return (
    <FormSchemaProvider value={{ properties: form.properties, questions }}>
      <div className="easel-editor rounded-[8px] border border-[var(--border)] p-4">
        <BlockNoteView
          editor={editor}
          onChange={() => onDocumentChange(editor.document as any[])}
          slashMenu={false}
        />
        <div className="mt-3 flex items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline">
                <Plus size={14} /> Add a question
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[240px] p-1.5">
              <button
                type="button"
                className="flex h-7 w-full items-center gap-2 rounded-[4px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                onClick={() => addQuestion()}
              >
                <Plus size={14} /> New property
              </button>
              {form.properties
                .filter((p) =>
                  [
                    "title",
                    "text",
                    "number",
                    "select",
                    "multi_select",
                    "status",
                    "date",
                    "person",
                    "files",
                    "checkbox",
                    "url",
                    "email",
                    "phone",
                  ].includes(p.type),
                )
                .map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="flex h-7 w-full items-center gap-2 rounded-[4px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                    onClick={() => addQuestion(p.id)}
                  >
                    {p.name}
                  </button>
                ))}
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </FormSchemaProvider>
  );
}

function FormSettings({
  form,
  onChange,
}: {
  form: FormDTO;
  onChange: (settings: Record<string, unknown>) => Promise<void>;
}) {
  const s = form.settings ?? {};
  return (
    <div className="flex flex-col gap-2">
      <Input
        placeholder="Form title"
        defaultValue={s.title ?? ""}
        onBlur={(e) => onChange({ title: e.target.value })}
      />
      <Input
        placeholder="Submit button label"
        defaultValue={s.submitLabel ?? "Submit"}
        onBlur={(e) => onChange({ submitLabel: e.target.value })}
      />
      <Select
        value={s.confirmationType ?? "message"}
        onValueChange={(confirmationType) => onChange({ confirmationType })}
        options={[
          { value: "message", label: "Show a message" },
          { value: "redirect", label: "Redirect to a URL" },
        ]}
      />
      {s.confirmationType === "redirect" ? (
        <Input
          placeholder="https://…"
          defaultValue={s.redirectUrl ?? ""}
          onBlur={(e) => onChange({ redirectUrl: e.target.value })}
        />
      ) : (
        <Textarea
          rows={2}
          placeholder="Thanks — your response has been recorded."
          defaultValue={s.confirmationMessage ?? ""}
          onBlur={(e) => onChange({ confirmationMessage: e.target.value })}
        />
      )}
      <label className="flex items-center justify-between text-[13px]">
        Accepting responses
        <Switch
          checked={s.accepting !== false}
          onCheckedChange={(v) => onChange({ accepting: v })}
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Require sign in
        <Switch checked={!!s.requireLogin} onCheckedChange={(v) => onChange({ requireLogin: v })} />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        One response per person
        <Switch checked={!!s.onePerUser} onCheckedChange={(v) => onChange({ onePerUser: v })} />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Notify in app
        <Switch
          checked={s.notifyInApp !== false}
          onCheckedChange={(v) => onChange({ notifyInApp: v })}
        />
      </label>
      <label className="flex items-center justify-between text-[13px]">
        Notify on Discord
        <Switch
          checked={!!s.notifyDiscord}
          onCheckedChange={(v) => onChange({ notifyDiscord: v })}
        />
      </label>
      <Input
        type="datetime-local"
        defaultValue={s.closesAt ? new Date(s.closesAt).toISOString().slice(0, 16) : ""}
        onBlur={(e) =>
          onChange({ closesAt: e.target.value ? new Date(e.target.value).toISOString() : null })
        }
      />
      <Input
        type="number"
        placeholder="Response limit"
        defaultValue={s.responseLimit ?? ""}
        onBlur={(e) => onChange({ responseLimit: e.target.value ? Number(e.target.value) : null })}
      />
      <Select
        value={s.submitterPropertyId ?? ""}
        onValueChange={(submitterPropertyId) => onChange({ submitterPropertyId })}
        placeholder="Record the responder in…"
        options={[
          { value: "", label: "Do not record" },
          ...form.properties
            .filter((p) => p.type === "person")
            .map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
    </div>
  );
}
