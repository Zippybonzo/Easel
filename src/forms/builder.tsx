"use client";

import type { DatabaseStore } from "@/database/store";
import type { PropertyDTO } from "@/database/types";
import { createFilePanel } from "@/editor/file-panel";
import { pasteFiles, shouldPasteAsFiles } from "@/editor/paste-files";
import { type SlashItem, filterSlashItems } from "@/editor/slash-menu";
import { SlashMenu } from "@/editor/suggestion-menu";
import { debounce } from "@/lib/debounce";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import {
  FilePanelController,
  SuggestionMenuController,
  useCreateBlockNote,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { AlignLeft, Copy, Plus, Settings2, SplitSquareVertical } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { QuestionBlock, newQuestionBlock, prefersLongAnswer } from "./question-block";
import { FormResponses } from "./responses";
import { FormRuntime } from "./runtime";
import { type FormQuestionRef, FormSchemaProvider } from "./schema-context";
import { SectionBlock, ensureOpeningSection, newSectionBlock } from "./section-block";
import { splitSections } from "./sections";
import { QUESTION_PROPERTY_TYPES, buildFormSlashItems } from "./slash-menu";

const formFilePanel = createFilePanel({ teamspaceId: null });

const builderSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    image: defaultBlockSpecs.image,
    question: QuestionBlock(),
    section: SectionBlock(),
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
  const [doc, setDoc] = useState<any[]>([]);
  const [tab, setTab] = useState<"build" | "preview" | "responses">("build");

  useEffect(() => {
    apiGet<FormDTO>(`/api/forms/${viewId}`)
      .then((loaded) => {
        setForm(loaded);
        setDoc(loaded.document ?? []);
      })
      .catch(() => setForm(null));
  }, [viewId]);

  const save = useMemo(
    () =>
      debounce(async (document: any[]) => {
        await apiPatch(`/api/forms/${viewId}`, { document });
      }, 800),
    [viewId],
  );

  const onDocumentChange = (document: any[]) => {
    setDoc(document);
    save(document);
  };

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
        <BuilderCanvas form={form} doc={doc} store={store} onDocumentChange={onDocumentChange} />
      ) : tab === "preview" ? (
        <div className="rounded-[8px] border border-[var(--border)] p-6">
          <FormRuntime form={{ ...form, document: doc }} preview />
        </div>
      ) : (
        <FormResponses viewId={viewId} />
      )}
    </div>
  );
}

function BuilderCanvas({
  form,
  doc,
  store,
  onDocumentChange,
}: {
  form: FormDTO;
  doc: any[];
  store: DatabaseStore;
  onDocumentChange: (doc: any[]) => void;
}) {
  const { toast } = useToast();
  const editor = useCreateBlockNote(
    {
      schema: builderSchema,
      initialContent: form.document?.length
        ? form.document
        : [{ type: "heading", props: { level: 1 }, content: form.settings.title ?? "Form" }],
      uploadFile: async (file: File) => `/api/files/${await uploadFile(file)}`,
      pasteHandler: ({ event, editor: ed, defaultPasteHandler }) => {
        if (!shouldPasteAsFiles(event)) return defaultPasteHandler();
        event.preventDefault();
        void pasteFiles(ed, Array.from(event.clipboardData?.files ?? []));
        return true;
      },
    },
    [form.viewId],
  );

  const sections = useMemo(() => splitSections(doc), [doc]);

  const sectionRefs = useMemo(
    () =>
      sections.map((section, index) => ({
        id: section.id,
        title: section.title,
        index,
      })),
    [sections],
  );

  const questions = useMemo(() => {
    const out: FormQuestionRef[] = [];
    sections.forEach((section, sectionIndex) => {
      const walk = (blocks: any[]) => {
        for (const block of blocks ?? []) {
          if (block?.type === "question")
            out.push({
              id: block.id,
              label:
                (block.content ?? []).map((c: any) => c.text ?? "").join("") || "Untitled question",
              propertyId: block.props?.propertyId ?? "",
              sectionIndex,
            });
          if (block?.children?.length) walk(block.children);
        }
      };
      walk(section.blocks);
    });
    return out;
  }, [sections]);

  const createQuestionProperty = async (long?: boolean): Promise<string | null> => {
    try {
      const created = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${form.databaseId}/properties`,
        {
          name: long ? "Long answer" : "Question",
          type: "text",
          config: long ? { multiline: true } : {},
        },
      );
      store.refresh();
      return created.property.id;
    } catch (e) {
      toast((e as Error).message || "Could not add the question", { tone: "error" });
      return null;
    }
  };

  const appendBlock = (block: any) => {
    const last = editor.document[editor.document.length - 1];
    editor.insertBlocks([block], last, "after");
    onDocumentChange(editor.document as any[]);
  };

  const addQuestion = async (property?: PropertyDTO, long?: boolean) => {
    const targetId = property?.id ?? (await createQuestionProperty(long));
    if (!targetId) return;
    appendBlock(newQuestionBlock(targetId, property ? prefersLongAnswer(property) : long));
  };

  const addSection = () => {
    ensureOpeningSection(editor);
    appendBlock(newSectionBlock(`Section ${sections.length + 1}`));
  };

  const slashItems = useMemo(
    () =>
      editor
        ? buildFormSlashItems(editor, {
            properties: form.properties,
            onCreateQuestion: createQuestionProperty,
            sectionCount: sections.length,
          })
        : [],
    [editor, form.properties, form.databaseId, sections.length],
  );

  return (
    <FormSchemaProvider value={{ properties: form.properties, questions, sections: sectionRefs }}>
      <div className="easel-editor rounded-[8px] border border-[var(--border)] p-4">
        <BlockNoteView
          editor={editor}
          onChange={() => onDocumentChange(editor.document as any[])}
          slashMenu={false}
          filePanel={false}
        >
          <FilePanelController filePanel={formFilePanel} />
          <SuggestionMenuController<(query: string) => Promise<SlashItem[]>>
            triggerCharacter="/"
            suggestionMenuComponent={SlashMenu}
            getItems={async (query): Promise<SlashItem[]> => {
              try {
                return filterSlashItems(slashItems, query);
              } catch {
                return [];
              }
            }}
          />
        </BlockNoteView>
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
                <Plus size={14} /> Short answer
              </button>
              <button
                type="button"
                className="flex h-7 w-full items-center gap-2 rounded-[4px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                onClick={() => addQuestion(undefined, true)}
              >
                <AlignLeft size={14} /> Long answer
              </button>
              {form.properties
                .filter((p) => QUESTION_PROPERTY_TYPES.includes(p.type))
                .map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="flex h-7 w-full items-center gap-2 rounded-[4px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                    onClick={() => addQuestion(p)}
                  >
                    {p.name}
                  </button>
                ))}
            </PopoverContent>
          </Popover>
          <Button size="sm" variant="outline" onClick={addSection}>
            <SplitSquareVertical size={14} /> Add a section
          </Button>
          {sections.length > 1 ? (
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {sections.length} sections — respondents answer one at a time
            </span>
          ) : null}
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
