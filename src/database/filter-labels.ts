const PERSON_TYPES = ["person", "created_by", "last_edited_by"];

export function formatOperand(
  property: { type: string; options?: { id: string; name: string }[] },
  value: unknown,
  members: { id: string; name: string }[] = [],
): string {
  if (value === null || value === undefined) return "";
  if (PERSON_TYPES.includes(property.type) && typeof value === "string")
    return value === "@me" ? "Me" : (members.find((m) => m.id === value)?.name ?? "Someone");
  if (["select", "status", "multi_select"].includes(property.type))
    return property.options?.find((o) => o.id === value)?.name ?? String(value);
  if (typeof value === "object" && value && "kind" in value)
    return String((value as any).kind).replace(/_/g, " ");
  return String(value);
}
