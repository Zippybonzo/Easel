import type { PropertyTypeId } from "@/database/properties/registry.types";

export type TemplateCategory =
  | "personal"
  | "projects"
  | "docs"
  | "meetings"
  | "engineering"
  | "design";

export const TEMPLATE_CATEGORIES: { id: TemplateCategory; label: string }[] = [
  { id: "personal", label: "Personal" },
  { id: "projects", label: "Projects" },
  { id: "docs", label: "Docs & wikis" },
  { id: "meetings", label: "Meetings" },
  { id: "engineering", label: "Engineering" },
  { id: "design", label: "Design" },
];

export type TemplateLayout = "table" | "board" | "gallery" | "list" | "calendar" | "timeline";

export type TemplateProperty = {
  name: string;
  type: PropertyTypeId;
  config?: Record<string, unknown>;
  options?: { name: string; color?: string; group?: "todo" | "in_progress" | "complete" }[];
};

export type TemplateRow = { title: string; values?: Record<string, string> };

export type TemplateDatabase = {
  key: string;
  title: string;
  layout: TemplateLayout;
  properties: TemplateProperty[];
  extraViews?: { name: string; layout: TemplateLayout }[];
  rows?: TemplateRow[];
};

export type TemplateBlock = {
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: TemplateBlock[];
};

export type BuiltInTemplate = {
  id: string;
  category: TemplateCategory;
  name: string;
  description: string;
  emoji: string;
  title: string;
  blocks: TemplateBlock[];
  databases?: TemplateDatabase[];
};

export const DATABASE_REF_PREFIX = "$db:";
