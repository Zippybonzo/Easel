import type { PropertyDTO } from "@/database/types";
import type { Action, Trigger } from "./api";

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const hourLabel = (hour: number): string => {
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:00 ${suffix}`;
};

const nameOf = (properties: PropertyDTO[], id: string) =>
  properties.find((p) => p.id === id)?.name ?? "a deleted property";

export function describeTrigger(trigger: Trigger, properties: PropertyDTO[]): string {
  if (trigger.type === "page_added") return "a page is added";
  if (trigger.type === "property_edited")
    return `${nameOf(properties, trigger.propertyId)} is edited`;
  return trigger.frequency === "weekly"
    ? `it is ${WEEKDAYS[trigger.weekday ?? 1]} at ${hourLabel(trigger.hour)}`
    : `it is ${hourLabel(trigger.hour)} every day`;
}

export function describeAction(action: Action, properties: PropertyDTO[]): string {
  switch (action.type) {
    case "set_properties": {
      const names = Object.keys(action.values).map((id) => nameOf(properties, id));
      return `set ${names.join(", ") || "properties"}`;
    }
    case "add_page":
      return "add a page to another database";
    case "notify":
      return "send a notification";
    case "discord":
      return "send a Discord message";
    case "run_operation":
      return "run a saved operation";
  }
}

export function describeAutomation(
  triggers: Trigger[],
  actions: Action[],
  properties: PropertyDTO[],
): string {
  const when = triggers.map((t) => describeTrigger(t, properties)).join(" or ");
  const what = actions.map((a) => describeAction(a, properties)).join(", ");
  return `When ${when || "…"} → ${what || "…"}`;
}
