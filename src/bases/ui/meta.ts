import type { FieldType, ViewType } from "../types";

export const FIELD_META: Record<FieldType, { label: string; icon: string; hint: string }> = {
  text: { label: "Single line text", icon: "prop.title", hint: "A short piece of text" },
  long_text: { label: "Long text", icon: "prop.text", hint: "Paragraphs and notes" },
  number: { label: "Number", icon: "prop.number", hint: "Integers or decimals" },
  currency: { label: "Currency", icon: "prop.number", hint: "An amount of money" },
  percent: { label: "Percent", icon: "prop.number", hint: "Stored as a fraction, shown as %" },
  checkbox: { label: "Checkbox", icon: "prop.checkbox", hint: "Yes or no" },
  single_select: { label: "Single select", icon: "prop.select", hint: "One option from a list" },
  multi_select: { label: "Multiple select", icon: "prop.multi_select", hint: "Several options" },
  date: { label: "Date", icon: "prop.date", hint: "A day, optionally with a time" },
  email: { label: "Email", icon: "prop.email", hint: "An email address" },
  url: { label: "URL", icon: "prop.url", hint: "A web link" },
  phone: { label: "Phone number", icon: "prop.phone", hint: "A phone number" },
  rating: { label: "Rating", icon: "prop.status", hint: "A score out of 1 to 10" },
  user: { label: "Person", icon: "prop.person", hint: "Members of this workspace" },
  attachment: { label: "Attachment", icon: "prop.files", hint: "Files and images" },
  autonumber: { label: "Autonumber", icon: "prop.unique_id", hint: "A number that counts up" },
  created_time: {
    label: "Created time",
    icon: "prop.created_time",
    hint: "When the record was made",
  },
  modified_time: {
    label: "Last modified time",
    icon: "prop.last_edited_time",
    hint: "When it last changed",
  },
  created_by: { label: "Created by", icon: "prop.created_by", hint: "Who made the record" },
  modified_by: {
    label: "Last modified by",
    icon: "prop.last_edited_by",
    hint: "Who last changed it",
  },
  link: {
    label: "Link to another record",
    icon: "prop.relation",
    hint: "Records in another table",
  },
  lookup: { label: "Lookup", icon: "prop.rollup", hint: "Show a field from linked records" },
  rollup: { label: "Rollup", icon: "prop.rollup", hint: "Summarise linked records" },
  count: { label: "Count", icon: "prop.number", hint: "How many records are linked" },
  formula: { label: "Formula", icon: "prop.formula", hint: "Compute from other fields" },
  button: { label: "Button", icon: "prop.button", hint: "Runs an automation" },
};

export const FIELD_GROUPS: { label: string; types: FieldType[] }[] = [
  {
    label: "Basic",
    types: [
      "text",
      "long_text",
      "number",
      "currency",
      "percent",
      "checkbox",
      "single_select",
      "multi_select",
      "date",
      "rating",
    ],
  },
  { label: "Contact", types: ["email", "url", "phone", "user", "attachment"] },
  { label: "Relationships", types: ["link", "lookup", "rollup", "count"] },
  {
    label: "Computed",
    types: [
      "formula",
      "autonumber",
      "created_time",
      "modified_time",
      "created_by",
      "modified_by",
      "button",
    ],
  },
];

export const VIEW_META: Record<ViewType, { label: string; icon: string }> = {
  grid: { label: "Grid", icon: "view.table" },
  kanban: { label: "Kanban", icon: "view.board" },
  gallery: { label: "Gallery", icon: "view.gallery" },
  calendar: { label: "Calendar", icon: "view.calendar" },
};
