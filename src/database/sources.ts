import type { DataSourceDTO, DatabaseDTO, ViewDTO } from "./types";

export const sourcesOf = (container: DatabaseDTO | null | undefined): DataSourceDTO[] =>
  container?.sources?.length
    ? container.sources
    : container
      ? [
          {
            id: container.pageId,
            title: container.title,
            icon: container.icon,
            origin: "self",
            accessible: true,
            canEdit: true,
            titlePropertyId: container.titlePropertyId,
            locked: container.locked,
            properties: container.properties,
          },
        ]
      : [];

export const sourceById = (
  container: DatabaseDTO | null | undefined,
  sourceId: string | null | undefined,
): DataSourceDTO | null => sourcesOf(container).find((s) => s.id === sourceId) ?? null;

export const sourceTitle = (source: Pick<DataSourceDTO, "title" | "accessible">) =>
  source.accessible ? source.title || "Untitled" : "Private data source";

export function sourceDatabase(
  container: DatabaseDTO,
  sourceId: string | null | undefined,
): DatabaseDTO {
  const containerId = container.containerId ?? container.pageId;
  if (!sourceId || sourceId === container.pageId)
    return container.containerId ? container : { ...container, containerId };
  const source = sourceById(container, sourceId);
  if (!source) return container.containerId ? container : { ...container, containerId };
  return {
    ...container,
    pageId: source.id,
    title: source.title,
    icon: source.icon,
    titlePropertyId: source.titlePropertyId,
    locked: container.locked || source.locked,
    properties: source.properties,
    containerId,
  };
}

export const hasManySources = (container: DatabaseDTO | null | undefined) =>
  sourcesOf(container).length > 1;

export const viewsOfSource = (container: DatabaseDTO, sourceId: string): ViewDTO[] =>
  container.views.filter((v) => v.databaseId === sourceId);
