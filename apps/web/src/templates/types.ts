import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { ViewOptions } from "@/database/types";
import type { PageStyle } from "@/lib/page-style-core";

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

export type TemplateRow = {
  title: string;
  values?: Record<string, string>;
  /** An emoji for the row's icon. */
  icon?: string;
  /** A cover gradient id from src/ui/gradients.ts. */
  cover?: string;
};

export type TemplateDatabase = {
  key: string;
  title: string;
  layout: TemplateLayout;
  properties: TemplateProperty[];
  extraViews?: { name: string; layout: TemplateLayout }[];
  /** Options for the main view, e.g. `{ showTitle: false, cardSize: "small" }`. */
  viewOptions?: Partial<ViewOptions>;
  rows?: TemplateRow[];
};

export type TemplateBlock = {
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: TemplateBlock[];
};

/** A sub-page the template creates; blocks link to it with PAGE_REF_PREFIX + key. */
export type TemplatePage = {
  key: string;
  title: string;
  emoji?: string;
  blocks?: TemplateBlock[];
};

export type TemplatePageSettings = {
  fullWidth?: boolean;
  style?: Partial<PageStyle>;
  /** A cover gradient id from src/ui/gradients.ts. */
  cover?: string;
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
  pages?: TemplatePage[];
  settings?: TemplatePageSettings;
};

export const DATABASE_REF_PREFIX = "$db:";
export const PAGE_REF_PREFIX = "$page:";
