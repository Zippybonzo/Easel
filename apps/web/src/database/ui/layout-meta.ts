export const layoutLabels = {
  table: "Table",
  board: "Board",
  gallery: "Gallery",
  list: "List",
  calendar: "Calendar",
  timeline: "Timeline",
  chart: "Chart",
  map: "Map",
  feed: "Feed",
  form: "Form",
  dashboard: "Dashboard",
} as const;

export const layoutIcons = {
  table: "view.table",
  board: "view.board",
  gallery: "view.gallery",
  list: "view.list",
  calendar: "view.calendar",
  timeline: "view.timeline",
  chart: "view.chart",
  map: "view.map",
  feed: "view.feed",
  form: "view.form",
  dashboard: "view.dashboard",
} as const;

export type LayoutId = keyof typeof layoutLabels;

export const layoutOrder: LayoutId[] = [
  "table",
  "board",
  "gallery",
  "list",
  "chart",
  "dashboard",
  "timeline",
  "feed",
  "map",
  "calendar",
  "form",
];

export const propertyIcons: Record<string, string> = {
  title: "prop.title",
  text: "prop.text",
  number: "prop.number",
  select: "prop.select",
  multi_select: "prop.multi_select",
  status: "prop.status",
  date: "prop.date",
  person: "prop.person",
  files: "prop.files",
  checkbox: "prop.checkbox",
  url: "prop.url",
  email: "prop.email",
  phone: "prop.phone",
  formula: "prop.formula",
  relation: "prop.relation",
  rollup: "prop.rollup",
  created_time: "prop.created_time",
  last_edited_time: "prop.last_edited_time",
  created_by: "prop.created_by",
  last_edited_by: "prop.last_edited_by",
  unique_id: "prop.unique_id",
  button: "prop.button",
  place: "prop.place",
  verification: "prop.verification",
};

/** The icon a property shows: the one picked for it (always monochrome), else its type's. */
export const propertyIconOf = (property: {
  type: string;
  config?: Record<string, any> | null;
}): string => {
  const picked = property.config?.icon;
  return typeof picked === "string" && picked ? picked : (propertyIcons[property.type] ?? "Square");
};
