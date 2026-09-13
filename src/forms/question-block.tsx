"use client";

import { propertyIcons } from "@/database/ui/layout-meta";
import { Icon } from "@/ui/icon";
import { Input, Select, Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { Settings2 } from "lucide-react";
import { QuestionInput } from "./inputs";
import { useFormSchema } from "./schema-context";

export const QuestionBlock = createReactBlockSpec(
  {
    type: "question",
    propSchema: {
      ...defaultProps,
      propertyId: { default: "" },
      description: { default: "" },
      required: { default: false },
      placeholder: { default: "" },
      inputOverride: { default: "{}" },
      conditional: { default: "" },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const { properties, questions } = useFormSchema();
      const property = properties.find((p) => p.id === block.props.propertyId);

      return (
        <div className="group my-2 rounded-[6px] border border-[var(--border)] p-3">
          <div className="mb-1 flex items-center gap-2">
            <span className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)]">
              <Icon name={propertyIcons[property?.type ?? "text"] ?? "Square"} size={13} />
              {property?.name ?? "Unbound question"}
            </span>
            {block.props.required ? (
              <span className="text-[12px] text-[var(--danger)]">Required</span>
            ) : null}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  contentEditable={false}
                  className="ml-auto flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-100"
                  aria-label="Question settings"
                >
                  <Settings2 size={14} />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[280px] p-3">
                <div className="flex flex-col gap-2">
                  <Select
                    value={block.props.propertyId}
                    onValueChange={(propertyId) =>
                      editor.updateBlock(block, { props: { propertyId } } as any)
                    }
                    placeholder="Bind to a property"
                    options={properties.map((p) => ({ value: p.id, label: p.name }))}
                  />
                  <Input
                    placeholder="Description"
                    defaultValue={block.props.description}
                    onBlur={(e) =>
                      editor.updateBlock(block, { props: { description: e.target.value } } as any)
                    }
                  />
                  <Input
                    placeholder="Placeholder"
                    defaultValue={block.props.placeholder}
                    onBlur={(e) =>
                      editor.updateBlock(block, { props: { placeholder: e.target.value } } as any)
                    }
                  />
                  <label className="flex items-center justify-between text-[13px]">
                    Required
                    <Switch
                      checked={!!block.props.required}
                      onCheckedChange={(required) =>
                        editor.updateBlock(block, { props: { required } } as any)
                      }
                    />
                  </label>
                  {property && ["select", "status"].includes(property.type) ? (
                    <Select
                      value={parseOverride(block.props.inputOverride).display ?? "dropdown"}
                      onValueChange={(display) =>
                        editor.updateBlock(block, {
                          props: {
                            inputOverride: JSON.stringify({
                              ...parseOverride(block.props.inputOverride),
                              display,
                            }),
                          },
                        } as any)
                      }
                      options={[
                        { value: "dropdown", label: "Dropdown" },
                        { value: "radio", label: "Radio buttons" },
                      ]}
                    />
                  ) : null}
                  {property?.type === "multi_select" ? (
                    <Select
                      value={parseOverride(block.props.inputOverride).display ?? "chips"}
                      onValueChange={(display) =>
                        editor.updateBlock(block, {
                          props: {
                            inputOverride: JSON.stringify({
                              ...parseOverride(block.props.inputOverride),
                              display,
                            }),
                          },
                        } as any)
                      }
                      options={[
                        { value: "chips", label: "Chips" },
                        { value: "checkboxes", label: "Checkboxes" },
                      ]}
                    />
                  ) : null}
                  {property?.type === "number" ? (
                    <div className="flex gap-1">
                      <Input
                        type="number"
                        placeholder="Min"
                        defaultValue={parseOverride(block.props.inputOverride).min ?? ""}
                        onBlur={(e) =>
                          editor.updateBlock(block, {
                            props: {
                              inputOverride: JSON.stringify({
                                ...parseOverride(block.props.inputOverride),
                                min: Number(e.target.value),
                              }),
                            },
                          } as any)
                        }
                      />
                      <Input
                        type="number"
                        placeholder="Max"
                        defaultValue={parseOverride(block.props.inputOverride).max ?? ""}
                        onBlur={(e) =>
                          editor.updateBlock(block, {
                            props: {
                              inputOverride: JSON.stringify({
                                ...parseOverride(block.props.inputOverride),
                                max: Number(e.target.value),
                              }),
                            },
                          } as any)
                        }
                      />
                    </div>
                  ) : null}
                  <ConditionalEditor block={block} editor={editor} questions={questions} />
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div ref={contentRef} className="text-[16px] font-medium" />
          {block.props.description ? (
            <p contentEditable={false} className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              {block.props.description}
            </p>
          ) : null}
          <div contentEditable={false} className="mt-2 opacity-60">
            {property ? (
              <QuestionInput
                property={property}
                value={undefined}
                onChange={() => {}}
                placeholder={block.props.placeholder}
                override={parseOverride(block.props.inputOverride)}
                disabled
              />
            ) : (
              <p className="text-[13px] text-[var(--text-tertiary)]">
                Choose a property for this question.
              </p>
            )}
          </div>
        </div>
      );
    },
  },
);

function ConditionalEditor({
  block,
  editor,
  questions,
}: {
  block: any;
  editor: any;
  questions: { id: string; label: string }[];
}) {
  const conditional = parseConditional(block.props.conditional);
  const rule = conditional?.rules?.[0];
  return (
    <div className="border-t border-[var(--border)] pt-2">
      <div className="mb-1 text-[12px] font-medium">Show this question when</div>
      <Select
        value={rule?.questionId ?? ""}
        onValueChange={(questionId) =>
          editor.updateBlock(block, {
            props: {
              conditional: questionId
                ? JSON.stringify({
                    match: "all",
                    rules: [
                      {
                        questionId,
                        operator: rule?.operator ?? "is_not_empty",
                        value: rule?.value ?? "",
                      },
                    ],
                  })
                : "",
            },
          } as any)
        }
        options={[
          { value: "", label: "Always show" },
          ...questions
            .filter((q) => q.id !== block.id)
            .map((q) => ({ value: q.id, label: q.label })),
        ]}
      />
      {rule ? (
        <div className="mt-1 flex gap-1">
          <Select
            value={rule.operator}
            onValueChange={(operator) =>
              editor.updateBlock(block, {
                props: {
                  conditional: JSON.stringify({ match: "all", rules: [{ ...rule, operator }] }),
                },
              } as any)
            }
            options={[
              { value: "is", label: "is" },
              { value: "is_not", label: "is not" },
              { value: "contains", label: "contains" },
              { value: "is_empty", label: "is empty" },
              { value: "is_not_empty", label: "is answered" },
            ]}
          />
          {!["is_empty", "is_not_empty"].includes(rule.operator) ? (
            <Input
              placeholder="Value"
              defaultValue={String(rule.value ?? "")}
              onBlur={(e) =>
                editor.updateBlock(block, {
                  props: {
                    conditional: JSON.stringify({
                      match: "all",
                      rules: [{ ...rule, value: e.target.value }],
                    }),
                  },
                } as any)
              }
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const parseOverride = (raw: unknown): Record<string, any> => {
  if (!raw) return {};
  if (typeof raw === "object") return raw as Record<string, any>;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
};

export const parseConditional = (raw: unknown): any => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
};
