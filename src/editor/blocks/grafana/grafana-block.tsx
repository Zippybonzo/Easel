"use client";

import {
  type GrafanaConfig,
  RANGES,
  exploreUrl,
  parseConfig,
  rangeLabel,
  runnableQueries,
  serializeConfig,
} from "@/lib/grafana/config";
import { useOptionalWorkspace } from "@/ui/app/providers";
import { Activity, Clock, ExternalLink, Pencil, RefreshCw } from "@/ui/icons";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/ui/menu";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { BarButton, BlockBar, startDrag, useBlockWidth } from "../block-chrome";
import { clearFreshBlock, isFreshBlock } from "../editor-context";
import { PanelBody } from "./grafana-panel";
import { type GrafanaStatus, useGrafanaQuery, useGrafanaStatus } from "./use-grafana";

export const GRAFANA_MIN_HEIGHT = 140;
export const GRAFANA_MAX_HEIGHT = 1200;
export const GRAFANA_DEFAULT_HEIGHT = 300;

export const clampGrafanaHeight = (height: number): number =>
  Math.round(
    Math.max(
      GRAFANA_MIN_HEIGHT,
      Math.min(GRAFANA_MAX_HEIGHT, Number(height) || GRAFANA_DEFAULT_HEIGHT),
    ),
  );

// The editor brings CodeMirror and the PromQL grammar, so it loads when someone opens it.
const GrafanaEditor = dynamic(() => import("./grafana-editor").then((m) => m.GrafanaEditor), {
  ssr: false,
});

const openSettings = () =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "connections" }));

function Notice({
  children,
  action,
  onAction,
}: {
  children: React.ReactNode;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="easel-block-placeholder cursor-default hover:bg-[var(--bg-hover)]">
      <Activity size={16} className="shrink-0 text-[var(--text-tertiary)]" />
      <span className="min-w-0 flex-1">{children}</span>
      {action ? (
        <button
          type="button"
          onClick={onAction}
          className="easel-hover shrink-0 rounded-[6px] px-1.5 py-0.5 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--bg-active)]"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

function statusNotice(status: GrafanaStatus, admin: boolean) {
  if (status.state === "unconfigured")
    return admin ? (
      <Notice action="Open settings" onAction={openSettings}>
        Connect Grafana to this workspace in Settings → Connections to add charts.
      </Notice>
    ) : (
      <Notice>Grafana isn’t connected to this workspace yet. Ask a workspace admin.</Notice>
    );
  if (status.state === "denied")
    return <Notice>Grafana charts are only shown to members of this workspace.</Notice>;
  if (status.state === "error")
    return <Notice>Couldn’t load the Grafana chart: {status.message}</Notice>;
  return null;
}

function GrafanaChartView({
  config: saved,
  status,
  height,
  editable,
  onEdit,
  onRange,
  onHeight,
}: {
  config: GrafanaConfig;
  status: Extract<GrafanaStatus, { state: "ready" }>;
  height: number;
  editable: boolean;
  onEdit: () => void;
  onRange: (range: GrafanaConfig["range"]) => void;
  onHeight: (height: number) => void;
}) {
  const [measure, width] = useBlockWidth();
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [live, setLive] = useState<number | null>(null);
  // People who can't edit the page can still look at another range; it just isn't saved.
  const [viewRange, setViewRange] = useState<GrafanaConfig["range"] | null>(null);
  const config = viewRange && !editable ? { ...saved, range: viewRange } : saved;
  const shown = live ?? height;
  // Bars need room to be bars: fewer, wider buckets than a line over the same width.
  const query = useGrafanaQuery(config, {
    enabled: true,
    node,
    width: config.viz === "bars" ? width / 4 : width,
  });
  const datasourceUid = config.datasourceUid || status.defaultDatasourceUid || "";
  const title = config.title || runnableQueries(config)[0]?.expr || "Grafana chart";

  const resize = (event: React.PointerEvent) => {
    const start = shown;
    startDrag(
      event,
      (_dx, dy) => setLive(clampGrafanaHeight(start + dy)),
      (_dx, dy) => {
        setLive(null);
        onHeight(clampGrafanaHeight(start + dy));
      },
    );
  };

  return (
    <figure
      ref={(el) => {
        measure(el);
        setNode(el);
      }}
      className="easel-grafana"
      data-resizing={live !== null || undefined}
      contentEditable={false}
    >
      <figcaption className="easel-grafana-head">
        <span
          className={
            config.title
              ? "easel-grafana-title"
              : "easel-grafana-title font-mono text-[12px] font-normal text-[var(--text-secondary)]"
          }
          title={title}
        >
          {title}
        </span>
        <span className="easel-grafana-range">{rangeLabel(config.range).replace("Last ", "")}</span>
        <BlockBar className="easel-grafana-bar">
          {editable ? (
            <BarButton label="Edit chart" onClick={onEdit}>
              <Pencil size={14} />
            </BarButton>
          ) : null}
          <Menu modal={false}>
            <MenuTrigger asChild>
              <BarButton label="Time range">
                <Clock size={14} />
              </BarButton>
            </MenuTrigger>
            <MenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
              <MenuRadioGroup
                value={config.range}
                onValueChange={(v) =>
                  editable
                    ? onRange(v as GrafanaConfig["range"])
                    : setViewRange(v as GrafanaConfig["range"])
                }
              >
                {RANGES.map((r) => (
                  <MenuRadioItem key={r.key} value={r.key}>
                    {r.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
          <BarButton label="Refresh" onClick={query.refetch}>
            <RefreshCw size={14} className={query.loading ? "easel-spin" : undefined} />
          </BarButton>
          <BarButton
            label="Open in Grafana"
            onClick={() =>
              window.open(
                exploreUrl(status.url, datasourceUid, config),
                "_blank",
                "noopener,noreferrer",
              )
            }
          >
            <ExternalLink size={14} />
          </BarButton>
        </BlockBar>
      </figcaption>
      <div className="easel-grafana-body" style={{ height: shown }}>
        <PanelBody config={config} state={query} width={width} hasQueries={query.hasQueries} />
      </div>
      {query.data && query.error ? (
        <p className="easel-grafana-stale" role="status">
          Showing the last result. {query.error}
        </p>
      ) : null}
      {editable ? (
        <div
          className="easel-resize-y"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize chart height"
          aria-valuemin={GRAFANA_MIN_HEIGHT}
          aria-valuemax={GRAFANA_MAX_HEIGHT}
          aria-valuenow={shown}
          tabIndex={0}
          onPointerDown={resize}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 100 : 20;
            onHeight(clampGrafanaHeight(shown + (event.key === "ArrowDown" ? step : -step)));
          }}
        />
      ) : null}
    </figure>
  );
}

function GrafanaBlockView({ block, editor }: { block: any; editor: any }) {
  const status = useGrafanaStatus();
  const editable = !!editor.isEditable;
  const config = useMemo(() => parseConfig(block.props.config), [block.props.config]);
  const [editing, setEditing] = useState(false);
  const ready = status.state === "ready";
  const empty = runnableQueries(config).length === 0;

  // A block just added from the slash menu opens straight into the editor.
  useEffect(() => {
    if (ready && editable && isFreshBlock(block.id)) {
      clearFreshBlock(block.id);
      setEditing(true);
    }
  }, [ready, editable, block.id]);

  const save = (next: GrafanaConfig) => {
    editor.updateBlock(block.id, { props: { config: serializeConfig(next) } });
    setEditing(false);
  };

  const role = useOptionalWorkspace()?.user.role;
  const notice = statusNotice(status, role === "owner" || role === "admin");
  let body: React.ReactNode;
  if (status.state === "loading")
    body = <div className="easel-skeleton h-[46px] w-full rounded-[8px]" />;
  else if (notice) body = notice;
  else if (empty)
    body = (
      <button
        type="button"
        disabled={!editable}
        onClick={() => setEditing(true)}
        className="easel-block-placeholder disabled:cursor-default"
      >
        <Activity size={16} className="shrink-0 text-[var(--text-tertiary)]" />
        {editable ? "Build a Grafana chart" : "This Grafana chart has no queries yet"}
      </button>
    );
  else
    body = (
      <GrafanaChartView
        config={config}
        status={status as Extract<GrafanaStatus, { state: "ready" }>}
        height={clampGrafanaHeight(block.props.height)}
        editable={editable}
        onEdit={() => setEditing(true)}
        onRange={(range) =>
          editor.updateBlock(block.id, { props: { config: serializeConfig({ ...config, range }) } })
        }
        onHeight={(height) => editor.updateBlock(block.id, { props: { height } })}
      />
    );

  return (
    <div contentEditable={false} className="my-1 w-full min-w-0">
      {body}
      {editing && ready ? (
        <GrafanaEditor
          open
          initial={config}
          defaultDatasourceUid={status.defaultDatasourceUid}
          onSave={save}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

export const GrafanaBlock = createReactBlockSpec(
  {
    type: "grafana",
    propSchema: {
      ...defaultProps,
      config: { default: "" },
      height: { default: GRAFANA_DEFAULT_HEIGHT },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <GrafanaBlockView block={block} editor={editor} />,
    toExternalHTML: ({ block }) => {
      const config = parseConfig(block.props.config);
      return <p>{config.title || "Grafana chart"}</p>;
    },
  },
);
