import {
  Action,
  ActionPanel,
  Icon,
  type LaunchProps,
  List,
  Toast,
  showHUD,
  showToast,
} from "@raycast/api";
import { showFailureToast, useCachedPromise } from "@raycast/utils";
import { useRef, useState } from "react";
import {
  type Hit,
  type Kind,
  createPage,
  home,
  iconOf,
  me,
  openInEasel,
  pagePath,
  plain,
  search,
  searchPath,
  titleOf,
  webUrl,
} from "./easel";

const KINDS: { value: Kind; title: string; icon: Icon }[] = [
  { value: "", title: "Everything", icon: Icon.MagnifyingGlass },
  { value: "page", title: "Pages", icon: Icon.Document },
  { value: "row", title: "Database rows", icon: Icon.List },
  { value: "database", title: "Databases", icon: Icon.AppWindowGrid3x3 },
  { value: "base", title: "Bases", icon: Icon.HardDrive },
];

/**
 * Easel's quick find, in Raycast: recent pages and favourites before you type, then the same
 * search the app uses, forgiving typos, narrowed by kind if you like. Results are cached, so
 * the list is there at once next time. Works as a fallback command too: type anything in
 * Raycast's root search and choose "Search Easel".
 */
export default function SearchEasel(props: LaunchProps) {
  const [query, setQuery] = useState(props.fallbackText ?? "");
  const [kind, setKind] = useState<Kind>("");
  const abortable = useRef<AbortController | null>(null);
  const typed = query.trim();

  const found = useCachedPromise(
    async (q: string, k: Kind) =>
      q ? { hits: await search(q, k, abortable.current?.signal) } : null,
    [typed, kind],
    { abortable, keepPreviousData: true, execute: typed.length > 0 },
  );
  const start = useCachedPromise(home, [], { keepPreviousData: true });
  const where = useCachedPromise(me, [], { keepPreviousData: true });
  const slug = where.data?.workspace?.slug ?? null;

  const showingStart = typed.length === 0;
  return (
    <List
      isLoading={showingStart ? start.isLoading : found.isLoading}
      searchText={query}
      searchBarPlaceholder={
        where.data?.workspace ? `Search ${where.data.workspace.name}` : "Search Easel"
      }
      onSearchTextChange={setQuery}
      throttle
      searchBarAccessory={
        <List.Dropdown tooltip="What to find" storeValue onChange={(v) => setKind(v as Kind)}>
          {KINDS.map((k) => (
            <List.Dropdown.Item
              key={k.value || "all"}
              title={k.title}
              value={k.value}
              icon={k.icon}
            />
          ))}
        </List.Dropdown>
      }
    >
      {showingStart ? (
        <>
          <List.Section title="Favorites">
            {start.data?.favorites.map((hit) => (
              <PageItem key={`f-${hit.pageId}`} hit={hit} query="" kind={kind} slug={slug} />
            ))}
          </List.Section>
          <List.Section title="Recent">
            {start.data?.recent.map((hit) => (
              <PageItem key={`r-${hit.pageId}`} hit={hit} query="" kind={kind} slug={slug} />
            ))}
          </List.Section>
        </>
      ) : (
        <List.Section
          title="Results"
          subtitle={found.data ? String(found.data.hits.length) : undefined}
        >
          {found.data?.hits.map((hit) => (
            <PageItem key={hit.pageId} hit={hit} query={typed} kind={kind} slug={slug} />
          ))}
        </List.Section>
      )}
      {!showingStart && found.data && found.data.hits.length === 0 ? (
        <List.EmptyView
          icon={Icon.MagnifyingGlass}
          title="Nothing found"
          description={`⏎ makes a page called “${typed}”; ⌘⇧F opens Easel's full search.`}
          actions={
            <ActionPanel>
              <NewPageAction title={typed} />
              {slug ? <FullSearchAction slug={slug} query={typed} kind={kind} /> : null}
            </ActionPanel>
          }
        />
      ) : null}
    </List>
  );
}

function PageItem({
  hit,
  query,
  kind,
  slug,
}: { hit: Hit; query: string; kind: Kind; slug: string | null }) {
  const title = titleOf(hit);
  const where = hit.path.map(titleOf).join(" / ");
  const snippet = plain(hit.snippet);
  const url = webUrl(pagePath(hit.pageId));
  return (
    <List.Item
      title={title}
      subtitle={snippet && snippet !== title ? snippet : where}
      icon={iconOf(hit)}
      accessories={[
        ...(snippet && where ? [{ text: where, tooltip: where }] : []),
        ...(hit.lastEditedAt ? [{ date: new Date(hit.lastEditedAt), tooltip: "Last edited" }] : []),
      ]}
      keywords={hit.path.map(titleOf)}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            <Action
              title="Open in Easel"
              icon={Icon.ArrowNe}
              onAction={() => openInEasel(pagePath(hit.pageId))}
            />
            <Action.OpenInBrowser url={url} />
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action.CopyToClipboard
              title="Copy Link"
              content={url}
              shortcut={{ modifiers: ["cmd"], key: "c" }}
            />
            <Action.CopyToClipboard
              title="Copy Markdown Link"
              content={`[${title}](${url})`}
              shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
            />
            <Action.Paste
              title="Paste Link"
              content={url}
              shortcut={{ modifiers: ["cmd", "shift"], key: "v" }}
            />
          </ActionPanel.Section>
          {query ? (
            <ActionPanel.Section>
              {slug ? <FullSearchAction slug={slug} query={query} kind={kind} /> : null}
              <NewPageAction title={query} />
            </ActionPanel.Section>
          ) : null}
        </ActionPanel>
      }
    />
  );
}

function NewPageAction({ title }: { title: string }) {
  return (
    <Action
      title={`New Page “${title}”`}
      icon={Icon.NewDocument}
      shortcut={{ modifiers: ["cmd"], key: "n" }}
      onAction={async () => {
        const toast = await showToast({ style: Toast.Style.Animated, title: "Making the page…" });
        try {
          const id = await createPage(title);
          await toast.hide();
          await openInEasel(pagePath(id));
          await showHUD("Page made");
        } catch (error) {
          await toast.hide();
          await showFailureToast(error, { title: "Couldn't make the page" });
        }
      }}
    />
  );
}

function FullSearchAction({ slug, query, kind }: { slug: string; query: string; kind: Kind }) {
  return (
    <Action
      title="Open Full Search in Easel"
      icon={Icon.MagnifyingGlass}
      shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
      onAction={() => openInEasel(searchPath(slug, query, kind))}
    />
  );
}
