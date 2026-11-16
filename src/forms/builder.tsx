"use client";

import type { DatabaseStore } from "@/database/store";
import type { PropertyDTO } from "@/database/types";
import { propertyIcons } from "@/database/ui/layout-meta";
import { suggestPropertyType } from "@/database/ui/suggest";
import { createFilePanel } from "@/editor/file-panel";
import { pasteFiles, shouldPasteAsFiles } from "@/editor/paste-files";
import { type SlashItem, filterSlashItems } from "@/editor/slash-menu";
import { SlashMenu } from "@/editor/suggestion-menu";
import { api, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { uploadFile } from "@/lib/upload";
import { Button } from "@/ui/button";
import { ErrorNotice } from "@/ui/error-boundary";
import { Icon } from "@/ui/icon";
import { Copy, Plus, Settings2, SplitSquareVertical } from "@/ui/icons";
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
import { useEffect, useMemo, useRef, useState } from "react";
import { createOrderedSaver } from "./ordered-save";
import { QuestionBlock, newQuestionBlock, prefersLongAnswer } from "./question-block";
import { followQuestionName, followQuestionType } from "./question-name";
import { FormResponses } from "./responses";
import { FormRuntime } from "./runtime";
import { type FormQuestionRef, FormSchemaProvider } from "./schema-context";
import { SectionBlock, ensureOpeningSection, newSectionBlock } from "./section-block";
import { splitSections } from "./sections";
import { FormHeaderEditor, FormSettingsPanel } from "./settings-panel";
import { QUESTION_PROPERTY_TYPES, buildFormSlashItems } from "./slash-menu";

const TAB_CLASS =
  "easel-hover h-7 rounded-[6px] px-2 text-[14px] font-medium capitalize hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]";
const MENU_ROW_CLASS =
  "easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]";
const MENU_LABEL_CLASS =
  "flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]";

const RETYPE_LABEL: Record<string, string> = {
  email: "an email",
  phone: "a phone number",
  url: "a link",
};

type NewQuestionKind = {
  key: string;
  label: string;
  name: string;
  type: string;
  long?: boolean;
  config?: Record<string, unknown>;
  options?: { name: string; color?: string }[];
};

const NEW_QUESTION_KINDS: NewQuestionKind[] = [
  { key: "short", label: "Short answer", name: "Question", type: "text" },
  {
    key: "long",
    label: "Long answer",
    name: "Long answer",
    type: "text",
    long: true,
    config: { multiline: true },
  },
  { key: "number", label: "Number", name: "Number", type: "number" },
  {
    key: "select",
    label: "Select",
    name: "Choice",
    type: "select",
    options: [{ name: "Option 1" }, { name: "Option 2" }, { name: "Option 3" }],
  },
  {
    key: "multi",
    label: "Multi-select",
    name: "Choices",
    type: "multi_select",
    options: [{ name: "Option 1" }, { name: "Option 2" }, { name: "Option 3" }],
  },
  { key: "date", label: "Date", name: "Date", type: "date" },
  { key: "checkbox", label: "Checkbox", name: "Checkbox", type: "checkbox" },
  { key: "url", label: "URL", name: "Link", type: "url" },
  { key: "email", label: "Email", name: "Email", type: "email" },
  { key: "phone", label: "Phone", name: "Phone", type: "phone" },
  { key: "person", label: "Person (signed-in forms)", name: "Person", type: "person" },
  { key: "files", label: "File upload (signed-in forms)", name: "Files", type: "files" },
];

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
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    apiGet<FormDTO>(`/api/forms/${viewId}`)
      .then((loaded) => {
        if (!live) return;
        setForm(loaded);
        setDoc(loaded.document ?? []);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [viewId, attempt]);

  // Saves are debounced, so a failure is reported once and the next edit simply tries again.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const leaving = useRef(false);
  const save = useMemo(
    () =>
      createOrderedSaver(
        (document: any[]) => {
          const json = { document };
          // A page being closed lets only a keepalive request finish (its body must be small).
          const keepalive = leaving.current && JSON.stringify(json).length < 60_000;
          return keepalive
            ? api(`/api/forms/${viewId}`, { method: "PATCH", json, keepalive })
            : apiPatch(`/api/forms/${viewId}`, json);
        },
        800,
        () =>
          toastRef.current("Couldn’t save the form. Check your connection, then edit again.", {
            tone: "error",
          }),
      ),
    [viewId],
  );
  // Leaving the builder (or the tab) sends the last edit instead of dropping it.
  useEffect(() => {
    const onHide = () => {
      leaving.current = true;
      void save.flush();
    };
    const onShow = () => {
      leaving.current = false;
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      void save.flush();
    };
  }, [save]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/f/${form?.publicToken}`);
      toast("Form link copied");
    } catch {
      toast("Couldn’t copy the link", { tone: "error" });
    }
  };

  const onDocumentChange = (document: any[]) => {
    setDoc(document);
    save.save(document);
  };

  const updateSettings = async (settings: Record<string, unknown>) => {
    try {
      const next = await apiPatch<FormDTO>(`/api/forms/${viewId}`, { settings });
      setForm(next);
    } catch (e) {
      toast((e as Error).message || "Couldn’t save the form settings", { tone: "error" });
    }
  };

  if (!form && failed)
    return (
      <ErrorNotice
        title="This form couldn’t be loaded"
        detail="Check your connection and try again."
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  if (!form)
    return (
      <div className="flex flex-col gap-3" aria-hidden>
        <div className="flex gap-1">
          <Skeleton className="h-7 w-14" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-7 w-20" />
        </div>
        <Skeleton className="mt-2 h-8 w-56" />
        <Skeleton className="h-24 w-full max-w-[280px]" radius={8} />
        <Skeleton className="h-24 w-full max-w-[280px]" radius={8} />
      </div>
    );

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {(["build", "preview", "responses"] as const).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={`${TAB_CLASS} ${
              tab === t ? "bg-[var(--bg-hover)]" : "text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="subtle" onClick={copyLink}>
            <Copy size={14} aria-hidden /> Copy link
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="subtle" className="data-[state=open]:bg-[var(--bg-hover)]">
                <Settings2 size={14} aria-hidden /> Settings
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[340px] p-3">
              <FormSettingsPanel
                settings={form.settings ?? {}}
                properties={form.properties}
                onChange={updateSettings}
              />
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {tab === "build" ? (
        <FormHeaderEditor settings={form.settings ?? {}} onChange={updateSettings} />
      ) : null}

      {tab === "build" ? (
        <BuilderCanvas form={form} doc={doc} store={store} onDocumentChange={onDocumentChange} />
      ) : tab === "preview" ? (
        <div className="rounded-[8px] border border-[var(--border)] p-4 sm:p-6">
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
  const [adding, setAdding] = useState(false);
  const editor = useCreateBlockNote(
    {
      schema: builderSchema,
      initialContent: form.document?.length ? form.document : undefined,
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

  const [extraProperties, setExtraProperties] = useState<PropertyDTO[]>([]);
  // Names given to properties here as their questions were typed, ahead of the next load.
  const [renamed, setRenamed] = useState<Map<string, string>>(() => new Map());
  // Types a question's words gave its property here ("Your email" asks for an Email).
  const [retyped, setRetyped] = useState<Map<string, string>>(() => new Map());
  const properties = useMemo(() => {
    const known = new Set(form.properties.map((p) => p.id));
    return [...form.properties, ...extraProperties.filter((p) => !known.has(p.id))].map((p) => {
      const named = renamed.has(p.id) ? { ...p, name: renamed.get(p.id)! } : p;
      return retyped.has(p.id) ? ({ ...named, type: retyped.get(p.id)! } as PropertyDTO) : named;
    });
  }, [form.properties, extraProperties, renamed, retyped]);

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

  // A question's property takes the question's words as its name while nobody has named it
  // ("Question 2" becomes "Your email"), so responses read well as a table.
  const createdHere = useRef(new Set<string>());
  // Properties picked from the database: their names and types are the database's, not the form's.
  const pickedHere = useRef(new Set<string>());
  const seenText = useRef(new Map<string, string>());
  const declinedRetype = useRef(new Set<string>());
  const renameChain = useRef(new Map<string, Promise<unknown>>());
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const propertiesRef = useRef(properties);
  propertiesRef.current = properties;
  const storeRef = useRef(store);
  storeRef.current = store;
  const questionTexts = useMemo(() => {
    const out: { id: string; propertyId: string; text: string }[] = [];
    const walk = (blocks: any[]) => {
      for (const block of blocks ?? []) {
        if (block?.type === "question" && block.props?.propertyId)
          out.push({
            id: block.id,
            propertyId: block.props.propertyId,
            text: (block.content ?? []).map((c: any) => c.text ?? "").join(""),
          });
        if (block?.children?.length) walk(block.children);
      }
    };
    walk(doc);
    return out;
  }, [doc]);
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const question of questionTexts) {
        const previous = seenText.current.get(question.id);
        seenText.current.set(question.id, question.text);
        if (previous === undefined || previous === question.text) continue;
        const all = propertiesRef.current;
        const property = all.find((p) => p.id === question.propertyId);
        if (!property || pickedHere.current.has(property.id)) continue;
        // Answers already in a column mean it is the database's: leave its name and type be.
        if (
          storeRef.current.rows.some((r) => {
            const v = r.values[property.id];
            return v != null && v !== "" && !(Array.isArray(v) && !v.length);
          })
        )
          continue;
        const name = followQuestionName({
          text: question.text,
          previousText: previous,
          property,
          createdHere: createdHere.current.has(property.id),
          others: all.filter((p) => p.id !== property.id).map((p) => p.name),
        });
        const retype = declinedRetype.current.has(property.id)
          ? null
          : followQuestionType({
              text: question.text,
              property,
              createdHere: createdHere.current.has(property.id),
              suggest: (n) => suggestPropertyType(n),
            });
        // One property's requests go out in order, so the last words typed are the name kept.
        const chained = (run: () => Promise<unknown>) => {
          const next = (renameChain.current.get(property.id) ?? Promise.resolve())
            .catch(() => {})
            .then(run);
          renameChain.current.set(property.id, next);
          return next;
        };
        if (name) {
          setRenamed((prev) => new Map(prev).set(property.id, name));
          chained(() => apiPatch(`/api/properties/${property.id}`, { name }))
            .then(() => store.refresh())
            .catch(() =>
              setRenamed((prev) => {
                const next = new Map(prev);
                next.delete(property.id);
                return next;
              }),
            );
        }
        if (retype) {
          const setType = (type: string) =>
            setRetyped((prev) => new Map(prev).set(property.id, type));
          setType(retype);
          chained(() => apiPost(`/api/properties/${property.id}/convert`, { type: retype }))
            .then(() => {
              store.refresh();
              toastRef.current(`Now asks for ${RETYPE_LABEL[retype]}`, {
                action: {
                  label: "Undo",
                  onClick: () => {
                    declinedRetype.current.add(property.id);
                    setType("text");
                    chained(() =>
                      apiPost(`/api/properties/${property.id}/convert`, { type: "text" }),
                    ).then(() => store.refresh());
                  },
                },
              });
            })
            .catch(() =>
              setRetyped((prev) => {
                const next = new Map(prev);
                next.delete(property.id);
                return next;
              }),
            );
        }
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [questionTexts]);

  const createQuestionProperty = async (
    long?: boolean,
    kind?: NewQuestionKind,
  ): Promise<string | null> => {
    const spec = kind ?? (long ? NEW_QUESTION_KINDS[1]! : NEW_QUESTION_KINDS[0]!);
    try {
      const created = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${form.databaseId}/properties`,
        {
          name: spec.name,
          type: spec.type,
          config: spec.config ?? {},
          options: spec.options,
        },
      );
      store.refresh();
      createdHere.current.add(created.property.id);
      setExtraProperties((prev) => [...prev, created.property]);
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

  const addQuestion = async (property?: PropertyDTO, kind?: NewQuestionKind) => {
    const targetId = property?.id ?? (await createQuestionProperty(kind?.long, kind));
    if (!targetId) return;
    if (property) pickedHere.current.add(property.id);
    appendBlock(newQuestionBlock(targetId, property ? prefersLongAnswer(property) : kind?.long));
  };

  const addSection = () => {
    ensureOpeningSection(editor);
    appendBlock(newSectionBlock(`Section ${sections.length + 1}`));
  };

  const asked = useMemo(() => new Set(questions.map((q) => q.propertyId)), [questions]);
  const unaskedProperties = useMemo(
    () => properties.filter((p) => QUESTION_PROPERTY_TYPES.includes(p.type) && !asked.has(p.id)),
    [properties, asked],
  );

  const slashItems = useMemo(
    () =>
      editor
        ? buildFormSlashItems(editor, {
            properties,
            onCreateQuestion: createQuestionProperty,
            sectionCount: sections.length,
          })
        : [],
    [editor, properties, form.databaseId, sections.length],
  );

  return (
    <FormSchemaProvider value={{ properties, questions, sections: sectionRefs }}>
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
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Popover open={adding} onOpenChange={setAdding}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="data-[state=open]:bg-[var(--bg-hover)]"
              >
                <Plus size={14} aria-hidden /> Add a question
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[260px] p-1">
              {unaskedProperties.length ? (
                <>
                  <div className={MENU_LABEL_CLASS}>From an existing property</div>
                  {unaskedProperties.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className={MENU_ROW_CLASS}
                      onClick={() => {
                        setAdding(false);
                        void addQuestion(p);
                      }}
                    >
                      <Icon
                        name={propertyIcons[p.type] ?? "Square"}
                        size={15}
                        className="shrink-0 text-[var(--text-secondary)]"
                      />
                      <span className="min-w-0 truncate">{p.name}</span>
                    </button>
                  ))}
                </>
              ) : null}
              <div className={MENU_LABEL_CLASS}>New property</div>
              {NEW_QUESTION_KINDS.map((kind) => (
                <button
                  type="button"
                  key={kind.key}
                  className={MENU_ROW_CLASS}
                  onClick={() => {
                    setAdding(false);
                    void addQuestion(undefined, kind);
                  }}
                >
                  <Icon
                    name={propertyIcons[kind.type] ?? "Square"}
                    size={15}
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                  <span className="min-w-0 truncate">{kind.label}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <Button size="sm" variant="outline" onClick={addSection}>
            <SplitSquareVertical size={14} aria-hidden /> Add a section
          </Button>
          {sections.length > 1 ? (
            <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
              {sections.length} sections — respondents answer one at a time
            </span>
          ) : null}
        </div>
      </div>
    </FormSchemaProvider>
  );
}
