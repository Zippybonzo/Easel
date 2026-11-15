import { webhookFromRow } from "../integrations/webhooks";
import { enqueue } from "../queue/producer";
import { signatureOf } from "./logic";
import { databaseInterest } from "./store";

export const MAX_AUTOMATION_DEPTH = 1;

export async function emitAutomationEvent(input: {
  databaseId: string;
  pageId: string;
  event: "page_added" | "property_edited";
  changes?: Record<string, unknown>;
  actorId: string | null;
  depth?: number;
}): Promise<boolean> {
  const depth = input.depth ?? 0;
  if (depth === 0)
    await webhookFromRow({
      databaseId: input.databaseId,
      pageId: input.pageId,
      event: input.event,
      propertyIds: Object.keys(input.changes ?? {}),
      actorId: input.actorId,
    });
  if (depth === 0)
    await (await import("../ai/agents/events")).agentEventFromRow({
      databaseId: input.databaseId,
      pageId: input.pageId,
      event: input.event,
      actorId: input.actorId,
    });
  if (depth >= MAX_AUTOMATION_DEPTH) return false;
  try {
    const interest = await databaseInterest(input.databaseId);
    const propertyIds = Object.keys(input.changes ?? {});
    const wanted =
      input.event === "page_added"
        ? interest.pageAdded
        : propertyIds.some((id) => interest.properties.includes(id));
    if (!wanted) return false;
    await enqueue({
      type: "automation",
      databaseId: input.databaseId,
      pageId: input.pageId,
      event: input.event,
      propertyIds: input.event === "property_edited" ? propertyIds : undefined,
      actorId: input.actorId,
      depth,
      signature: signatureOf([propertyIds, input.changes ?? null]),
    });
    return true;
  } catch (error) {
    console.error("automation emit failed", error);
    return false;
  }
}
