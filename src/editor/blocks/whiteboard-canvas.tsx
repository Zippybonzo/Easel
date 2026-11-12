"use client";

import { cn } from "@/lib/cn";
import {
  type Point,
  type Rect,
  type View,
  constrain,
  dragShape,
  erasedBy,
  finishStroke,
  fitView,
  measureText,
  panBy,
  rectFromPoints,
  sceneBounds,
  screenToWorld,
  shapeAt,
  shapeBounds,
  shapesInRect,
  textFont,
  worldToScreen,
  zoomAt,
} from "@/lib/whiteboard/geometry";
import {
  LINE_HEIGHT,
  STICKY_SIZE,
  type Scene,
  type SceneOp,
  type Shape,
  type ShapeType,
  WB_COLORS,
  WB_SIZES,
  type WbColor,
  inkVar,
  makeShape,
  newShapeId,
  nextZ,
  sanitizeShape,
  sortShapes,
  stickyTint,
  tintVar,
} from "@/lib/whiteboard/model";
import { STICKY_PAD, type SvgNode, TEXT_PAD, shapeNodes } from "@/lib/whiteboard/render";
import { type Board, applyBoardOp, boardsOf, getBoard, readBoard } from "@/lib/whiteboard/ydoc";
import { Button } from "@/ui/button";
import {
  ArrowUpRight,
  Maximize,
  Minus,
  Palette,
  PenLine,
  Pencil,
  RotateCcw,
  Square,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from "@/ui/icons";
import {
  type CSSProperties,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

type Tool =
  | "select"
  | "hand"
  | "pen"
  | "highlighter"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "sticky"
  | "eraser";

const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  h: "hand",
  p: "pen",
  m: "highlighter",
  l: "line",
  a: "arrow",
  r: "rect",
  o: "ellipse",
  t: "text",
  s: "sticky",
  e: "eraser",
};

const HIT_SLOP = 6;
const ZOOM_STEP = 1.25;
const DRAFT_POINT_CAP = 400;

type Gesture =
  | { kind: "pan"; last: Point }
  | { kind: "pinch"; dist: number; mid: Point; view: View }
  | { kind: "draw"; type: "pen" | "highlighter"; points: number[] }
  | { kind: "shape"; type: ShapeType; origin: Point }
  | { kind: "move"; origin: Point; ids: string[]; dx: number; dy: number }
  | { kind: "marquee"; origin: Point; base: Set<string> }
  | { kind: "erase"; last: Point; hits: Set<string> };

type Preview = {
  draft?: Shape;
  offset?: { ids: Set<string>; dx: number; dy: number };
  marquee?: Rect;
  faded?: Set<string>;
};

type Editing = { shape: Shape; isNew: boolean; value: string };

type Peer = { id: number; name: string; color: string; x: number; y: number; draft: Shape | null };

type Style = { color: WbColor; size: number; fill: boolean };

const EMPTY: Preview = {};

/* ------------------------------------------------------------------- hooks ---- */

function useBoardScene(doc: Y.Doc, blockId: string): Scene {
  const [scene, setScene] = useState<Scene>(() => readBoard(getBoard(doc, blockId)));
  useEffect(() => {
    let board: Board | null = null;
    const onBoard = (event: Y.YMapEvent<Shape>) => {
      const source = board;
      if (!source) return;
      setScene((prev) => {
        const next = { ...prev };
        for (const key of event.keysChanged) {
          const shape = sanitizeShape(source.get(key), key);
          if (shape) next[key] = shape;
          else delete next[key];
        }
        return next;
      });
    };
    const attach = () => {
      const next = getBoard(doc, blockId);
      if (next === board) return;
      board?.unobserve(onBoard);
      board = next;
      board?.observe(onBoard);
      setScene(readBoard(board));
    };
    const root = boardsOf(doc);
    const onRoot = (event: Y.YMapEvent<Board>) => {
      if (event.keysChanged.has(blockId)) attach();
    };
    root.observe(onRoot);
    attach();
    setScene(readBoard(board));
    return () => {
      root.unobserve(onRoot);
      board?.unobserve(onBoard);
    };
  }, [doc, blockId]);
  return scene;
}

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;

function usePeers(awareness: Awareness | null, blockId: string): Peer[] {
  const [peers, setPeers] = useState<Peer[]>([]);
  useEffect(() => {
    if (!awareness) return;
    let last = "";
    const read = () => {
      const out: Peer[] = [];
      awareness.getStates().forEach((state, id) => {
        if (id === awareness.clientID) return;
        const wb = (state as any)?.whiteboard;
        if (!wb || wb.block !== blockId) return;
        if (!Number.isFinite(wb.x) || !Number.isFinite(wb.y)) return;
        const user = (state as any)?.user ?? {};
        const color =
          typeof user.color === "string" && SAFE_COLOR.test(user.color) ? user.color : "";
        out.push({
          id,
          name: String(user.name || "Someone").slice(0, 40),
          color: color || "var(--accent)",
          x: wb.x,
          y: wb.y,
          draft: wb.draft ? sanitizeShape(wb.draft, `peer-${id}`) : null,
        });
      });
      const key = JSON.stringify(out);
      if (key === last) return;
      last = key;
      setPeers(out);
    };
    read();
    awareness.on("change", read);
    return () => {
      awareness.off("change", read);
      setPeers([]);
    };
  }, [awareness, blockId]);
  return peers;
}

type LocalPresence = { block: string; x: number; y: number; draft: Shape | null } | null;

/** rAF-throttled writer for this client's whiteboard presence. */
function usePresence(awareness: Awareness | null, blockId: string) {
  const pending = useRef<LocalPresence | undefined>(undefined);
  const frame = useRef(0);
  const write = useCallback(
    (value: LocalPresence) => {
      if (!awareness) return;
      if (value === null && (awareness.getLocalState() as any)?.whiteboard?.block !== blockId)
        return;
      awareness.setLocalStateField("whiteboard", value);
    },
    [awareness, blockId],
  );
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      pending.current = undefined;
      write(null);
    },
    [write],
  );
  return useCallback(
    (value: LocalPresence) => {
      if (!awareness) return;
      pending.current = value;
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const next = pending.current;
        pending.current = undefined;
        if (next !== undefined) write(next);
      });
    },
    [awareness, write],
  );
}

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    // The first measure can land before the page has finished laying out (the page reveal and
    // the lazy chunk both shuffle sizes), so measure again once the frame has settled.
    const frame = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return size;
}

/* --------------------------------------------------------------- rendering ---- */

function NodeView({ node }: { node: SvgNode }) {
  const { stroke, fill, ...rest } = node.attrs;
  // CSS variables only resolve in style, not in SVG presentation attributes.
  const style: CSSProperties = { stroke: stroke as string, fill: fill as string };
  if (node.tag === "text")
    return (
      <text {...(rest as any)} style={{ fill: fill as string, whiteSpace: "pre" }}>
        {(node.lines ?? []).map((line, i) => (
          <tspan key={i} x={line.x} y={line.y}>
            {line.text || " "}
          </tspan>
        ))}
      </text>
    );
  const Tag = node.tag;
  return <Tag {...(rest as any)} style={style} />;
}

const cssColors = {
  ink: inkVar,
  tint: tintVar,
};

const ShapeView = memo(function ShapeView({ shape, faded }: { shape: Shape; faded: boolean }) {
  const nodes = shapeNodes(shape, cssColors);
  return (
    <g
      opacity={faded ? 0.25 : undefined}
      className={shape.type === "sticky" ? "easel-wb-sticky" : undefined}
    >
      {nodes.map((node, i) => (
        <NodeView key={i} node={node} />
      ))}
    </g>
  );
});

const ShapesLayer = memo(function ShapesLayer({
  shapes,
  offset,
  faded,
  hidden,
}: {
  shapes: Shape[];
  offset?: Preview["offset"];
  faded?: Set<string>;
  hidden: string | null;
}) {
  return (
    <g>
      {shapes.map((shape) => {
        if (shape.id === hidden) return null;
        const view = <ShapeView key={shape.id} shape={shape} faded={!!faded?.has(shape.id)} />;
        return offset?.ids.has(shape.id) ? (
          <g key={shape.id} transform={`translate(${offset.dx} ${offset.dy})`}>
            {view}
          </g>
        ) : (
          view
        );
      })}
    </g>
  );
});

/* ------------------------------------------------------------------- icons ---- */

const glyph = (children: ReactNode) => (
  <svg
    width={16}
    height={16}
    style={{ width: 16, height: 16 }}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.3}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
);

const SelectIcon = () => glyph(<path d="M4 2.5v10l2.8-2.6 1.9 4 1.6-.8-1.9-3.9H12z" />);
const HandIcon = () =>
  glyph(
    <path d="M5 8.5V4a1 1 0 0 1 2 0v3.5M7 7V3a1 1 0 0 1 2 0v4M9 7V3.8a1 1 0 0 1 2 0V8m0-1.5a1 1 0 0 1 2 0V10a4.5 4.5 0 0 1-4.5 4.5H8a4 4 0 0 1-3.2-1.6L2.6 10a1 1 0 0 1 1.6-1.2L5 9.8" />,
  );
const EllipseIcon = () => glyph(<ellipse cx="8" cy="8" rx="5.5" ry="4.5" />);
const StickyIcon = () => glyph(<path d="M3 3h10v6.5L9.5 13H3zM9.5 13V9.5H13" />);
const EraserIcon = () =>
  glyph(
    <path d="M6 13.5h7.5M3.2 9.7 9 3.9a1 1 0 0 1 1.4 0l2.7 2.7a1 1 0 0 1 0 1.4L7.6 13.5H5.9L3.2 10.8a.8.8 0 0 1 0-1.1zM6 7l4 4" />,
  );
const LineIcon = () => glyph(<path d="M3.5 12.5 12.5 3.5" />);
const RedoIcon = () => <RotateCcw size={16} style={{ transform: "scaleX(-1)" }} aria-hidden />;

const TOOLS: { tool: Tool; label: string; key: string; icon: ReactNode }[] = [
  { tool: "select", label: "Select", key: "V", icon: <SelectIcon /> },
  { tool: "hand", label: "Hand", key: "H", icon: <HandIcon /> },
  { tool: "pen", label: "Pen", key: "P", icon: <Pencil size={16} /> },
  { tool: "highlighter", label: "Highlighter", key: "M", icon: <PenLine size={16} /> },
  { tool: "eraser", label: "Eraser", key: "E", icon: <EraserIcon /> },
  { tool: "line", label: "Line", key: "L", icon: <LineIcon /> },
  { tool: "arrow", label: "Arrow", key: "A", icon: <ArrowUpRight size={16} /> },
  { tool: "rect", label: "Rectangle", key: "R", icon: <Square size={16} /> },
  { tool: "ellipse", label: "Ellipse", key: "O", icon: <EllipseIcon /> },
  { tool: "text", label: "Text", key: "T", icon: <Type size={16} /> },
  { tool: "sticky", label: "Sticky note", key: "S", icon: <StickyIcon /> },
];

const CURSORS: Record<Tool, string> = {
  select: "default",
  hand: "grab",
  pen: "crosshair",
  highlighter: "crosshair",
  line: "crosshair",
  arrow: "crosshair",
  rect: "crosshair",
  ellipse: "crosshair",
  text: "text",
  sticky: "copy",
  eraser: "cell",
};

function ToolButton({
  label,
  active,
  expanded,
  disabled,
  onClick,
  children,
  className,
}: {
  label: string;
  active?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={expanded === undefined ? active : undefined}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-[8px] px-1 text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-40 motion-safe:transition-colors",
        active &&
          "bg-[var(--accent-bg)] text-[var(--accent)] hover:bg-[var(--accent-bg)] hover:text-[var(--accent)]",
        className,
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <span className="mx-0.5 h-5 w-px shrink-0 bg-[var(--border)]" aria-hidden />;

const panelClass =
  "rounded-[12px] bg-[var(--bg-primary)] shadow-[var(--shadow-popover)] text-[var(--text-primary)]";

/* --------------------------------------------------------------- component ---- */

export type WhiteboardCanvasProps = {
  blockId: string;
  doc: Y.Doc | null;
  awareness: Awareness | null;
  editable: boolean;
  /** Checked at write time: the editor can turn read-only while the board is open. */
  canWrite: () => boolean;
};

export function WhiteboardCanvas({
  blockId,
  doc: sharedDoc,
  awareness,
  editable,
  canWrite,
}: WhiteboardCanvasProps) {
  const fallback = useRef<Y.Doc | null>(null);
  if (!sharedDoc && !fallback.current) fallback.current = new Y.Doc();
  const doc = sharedDoc ?? fallback.current!;
  const scene = useBoardScene(doc, blockId);
  const shapes = useMemo(() => sortShapes(scene), [scene]);
  const peers = usePeers(sharedDoc ? awareness : null, blockId);
  const publish = usePresence(sharedDoc ? awareness : null, blockId);

  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const size = useElementSize(rootRef);
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const autoFit = useRef(true);

  const [tool, setTool] = useState<Tool>(editable ? "select" : "hand");
  const [style, setStyle] = useState<Style>({ color: "default", size: WB_SIZES[0], fill: false });
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [preview, setPreview] = useState<Preview>(EMPTY);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [menu, setMenu] = useState<"style" | "clear" | null>(null);
  const [history, setHistory] = useState({ undo: false, redo: false });

  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const undoManager = useRef<Y.UndoManager | null>(null);
  const [origin] = useState(() => ({ whiteboard: blockId }));
  const uid = useRef(`wb-${Math.random().toString(36).slice(2, 8)}`).current;

  const selected = useMemo(() => {
    const live = new Set<string>();
    for (const id of selection) if (scene[id]) live.add(id);
    return live;
  }, [selection, scene]);

  const canEdit = editable;
  useEffect(() => {
    if (!editable) setTool((current) => (current === "select" ? current : "hand"));
  }, [editable]);

  // Keep the board framed until the person starts working with it.
  useEffect(() => {
    if (!autoFit.current || !size.width || !size.height) return;
    setView(fitView(sceneBounds(scene), size.width, size.height));
  }, [scene, size.width, size.height]);

  useEffect(() => {
    const manager = new Y.UndoManager(boardsOf(doc), {
      trackedOrigins: new Set([origin]),
      captureTimeout: 0,
    });
    undoManager.current = manager;
    const sync = () =>
      setHistory({ undo: manager.undoStack.length > 0, redo: manager.redoStack.length > 0 });
    manager.on("stack-item-added", sync);
    manager.on("stack-item-popped", sync);
    manager.on("stack-cleared", sync);
    sync();
    return () => {
      manager.destroy();
      if (undoManager.current === manager) undoManager.current = null;
    };
  }, [doc, origin]);

  // Wheel: ctrl/⌘ (and trackpad pinch) zooms; plain wheel pans only while the board has
  // focus, so scrolling past an untouched board never gets trapped.
  useEffect(() => {
    const root = rootRef.current;
    const svg = svgRef.current;
    if (!root || !svg) return;
    const onWheel = (event: WheelEvent) => {
      const zooming = event.ctrlKey || event.metaKey;
      if (!zooming && !root.contains(document.activeElement)) return;
      if (event.target instanceof Element && event.target.closest("[data-wb-chrome]")) return;
      event.preventDefault();
      autoFit.current = false;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const rect = svg.getBoundingClientRect();
      const p = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (zooming) {
        const delta = Math.max(-60, Math.min(60, event.deltaY * unit));
        setView((v) => zoomAt(v, Math.exp(-delta * 0.008), p));
      } else {
        const dx = (event.shiftKey ? event.deltaY : event.deltaX) * unit;
        const dy = (event.shiftKey ? 0 : event.deltaY) * unit;
        setView((v) => panBy(v, -dx, -dy));
      }
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, []);

  // Close the style / clear popovers on an outside press.
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-wb-menu]")) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [menu]);

  /* ----------------------------------------------------------------- writes -- */

  const commit = (op: SceneOp) => {
    if (!canEdit || !canWrite()) return false;
    return applyBoardOp(doc, blockId, op, origin);
  };

  const undo = () => {
    if (canEdit && canWrite()) undoManager.current?.undo();
  };
  const redo = () => {
    if (canEdit && canWrite()) undoManager.current?.redo();
  };

  const applyStyle = (patch: Partial<Style>) => {
    setStyle((prev) => ({ ...prev, ...patch }));
    if (!selected.size) return;
    const changed = [...selected].map((id) => {
      const shape = scene[id]!;
      const next = { ...shape, ...patch };
      if (shape.type === "text" && patch.size !== undefined) {
        const measured = measureText(next.text, textFont(next));
        next.w = measured.w;
        next.h = measured.h;
      }
      return next;
    });
    commit({ type: "put", shapes: changed });
  };

  const deleteSelection = () => {
    if (!selected.size) return;
    commit({ type: "delete", ids: [...selected] });
    setSelection(new Set());
  };

  /* ---------------------------------------------------------------- editing -- */

  const editingRef = useRef<Editing | null>(null);
  editingRef.current = editing;

  const startEditing = (shape: Shape, isNew: boolean) => {
    setSelection(new Set());
    setEditing({ shape, isNew, value: shape.text });
  };

  /** `refocus` returns keyboard focus to the board; a blur elsewhere must not steal it back. */
  const finishEditing = (refocus: boolean) => {
    const current = editingRef.current;
    if (!current) return;
    editingRef.current = null;
    setEditing(null);
    const text = current.value.replace(/\s+$/, "");
    const { shape, isNew } = current;
    if (shape.type === "text" && !text.trim()) {
      if (!isNew) commit({ type: "delete", ids: [shape.id] });
    } else if (text !== shape.text || isNew) {
      const next = { ...shape, text };
      if (shape.type === "text") Object.assign(next, measureText(text, textFont(shape)));
      commit({ type: "put", shapes: [next] });
    }
    if (refocus) rootRef.current?.focus({ preventScroll: true });
  };

  /* ---------------------------------------------------------------- pointer -- */

  const toScreen = (event: { clientX: number; clientY: number }): Point => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return;
    // A second finger turns whatever the first one started into a pinch; drop its draft.
    gesture.current = {
      kind: "pinch",
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      view,
    };
    setPreview(EMPTY);
    publish(null);
  };

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    event.stopPropagation();
    autoFit.current = false;
    if (document.activeElement !== rootRef.current) rootRef.current?.focus({ preventScroll: true });
    setMenu(null);
    const p = toScreen(event);
    pointers.current.set(event.pointerId, p);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {}
    if (pointers.current.size === 2) return startPinch();
    if (pointers.current.size > 2 || gesture.current) return;
    const world = screenToWorld(view, p);

    if (event.button === 1 || space || tool === "hand" || !canEdit) {
      event.preventDefault();
      gesture.current = { kind: "pan", last: p };
      setPanning(true);
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    const slop = HIT_SLOP / view.zoom;

    switch (tool) {
      case "select": {
        const hit = shapeAt(scene, world, slop);
        if (hit) {
          let ids: Set<string>;
          if (event.shiftKey) {
            ids = new Set(selected);
            if (ids.has(hit.id)) ids.delete(hit.id);
            else ids.add(hit.id);
          } else ids = selected.has(hit.id) ? selected : new Set([hit.id]);
          setSelection(ids);
          if (ids.has(hit.id))
            gesture.current = { kind: "move", origin: world, ids: [...ids], dx: 0, dy: 0 };
        } else {
          const base = event.shiftKey ? new Set(selected) : new Set<string>();
          setSelection(base);
          gesture.current = { kind: "marquee", origin: world, base };
        }
        return;
      }
      case "eraser": {
        const hits = new Set(erasedBy(scene, world, world, slop));
        gesture.current = { kind: "erase", last: world, hits };
        setPreview({ faded: hits });
        return;
      }
      case "pen":
      case "highlighter":
        gesture.current = { kind: "draw", type: tool, points: [world.x, world.y] };
        return;
      case "line":
      case "arrow":
      case "rect":
      case "ellipse":
        gesture.current = { kind: "shape", type: tool, origin: world };
        return;
      case "text": {
        const font = textFont(makeShape({ type: "text", size: style.size }));
        const shape = makeShape({
          type: "text",
          x: world.x - TEXT_PAD,
          y: world.y - TEXT_PAD - font * 0.7,
          color: style.color,
          size: style.size,
          z: nextZ(scene),
          ...measureText("", font),
        });
        setTool("select");
        startEditing(shape, true);
        return;
      }
      case "sticky": {
        const shape = makeShape({
          type: "sticky",
          x: world.x - STICKY_SIZE / 2,
          y: world.y - STICKY_SIZE / 2,
          w: STICKY_SIZE,
          h: STICKY_SIZE,
          color: style.color,
          z: nextZ(scene),
        });
        setTool("select");
        startEditing(shape, true);
        return;
      }
    }
  };

  const draftFrom = (g: Gesture, world: Point, shift: boolean): Shape | undefined => {
    if (g.kind === "draw")
      return makeShape({
        id: "draft",
        type: g.type,
        points: g.points,
        color: style.color,
        size: style.size,
      });
    if (g.kind === "shape") {
      const end = shift
        ? constrain(g.origin, world, g.type === "line" || g.type === "arrow" ? "angle" : "box")
        : world;
      return makeShape({
        id: "draft",
        type: g.type,
        ...dragShape(g.type, g.origin, end),
        color: style.color,
        size: style.size,
        fill: style.fill,
      });
    }
    return undefined;
  };

  const capped = (shape: Shape | undefined): Shape | null => {
    if (!shape) return null;
    if (shape.points.length <= DRAFT_POINT_CAP) return shape;
    const stride = Math.ceil(shape.points.length / DRAFT_POINT_CAP);
    const points: number[] = [];
    for (let i = 0; i < shape.points.length; i += 2 * stride)
      points.push(shape.points[i]!, shape.points[i + 1]!);
    points.push(shape.points.at(-2)!, shape.points.at(-1)!);
    return { ...shape, points };
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const p = toScreen(event);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, p);
    const g = gesture.current;
    const world = screenToWorld(view, p);
    if (!g) {
      publish({ block: blockId, x: world.x, y: world.y, draft: null });
      return;
    }
    switch (g.kind) {
      case "pan":
        setView((v) => panBy(v, p.x - g.last.x, p.y - g.last.y));
        g.last = p;
        return;
      case "pinch": {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        setView(() =>
          panBy(zoomAt(g.view, dist / g.dist, g.mid), mid.x - g.mid.x, mid.y - g.mid.y),
        );
        return;
      }
      case "draw": {
        const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
        const points = samples.length ? samples.map(toScreen) : [p];
        const min = 0.75 / view.zoom;
        for (const sp of points) {
          const w = screenToWorld(view, sp);
          const lx = g.points[g.points.length - 2]!;
          const ly = g.points[g.points.length - 1]!;
          if (Math.hypot(w.x - lx, w.y - ly) >= min) g.points.push(w.x, w.y);
        }
        break;
      }
      case "shape":
        break;
      case "move":
        g.dx = world.x - g.origin.x;
        g.dy = world.y - g.origin.y;
        setPreview({ offset: { ids: new Set(g.ids), dx: g.dx, dy: g.dy } });
        break;
      case "marquee": {
        const rect = rectFromPoints(g.origin, world);
        const next = new Set(g.base);
        for (const id of shapesInRect(scene, rect)) next.add(id);
        setSelection(next);
        setPreview({ marquee: rect });
        break;
      }
      case "erase": {
        for (const id of erasedBy(scene, g.last, world, HIT_SLOP / view.zoom)) g.hits.add(id);
        g.last = world;
        setPreview({ faded: new Set(g.hits) });
        break;
      }
    }
    const draft = draftFrom(g, world, event.shiftKey);
    if (draft) setPreview({ draft });
    publish({ block: blockId, x: world.x, y: world.y, draft: capped(draft) });
  };

  const endGesture = (event: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
    pointers.current.delete(event.pointerId);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {}
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    setPanning(false);
    setPreview(EMPTY);
    const world = screenToWorld(view, toScreen(event));
    publish({ block: blockId, x: world.x, y: world.y, draft: null });
    if (cancelled) return;
    switch (g.kind) {
      case "draw": {
        const stroke = finishStroke(g.points, 0.5 / view.zoom);
        commit({
          type: "put",
          shapes: [
            makeShape({
              type: g.type,
              ...stroke,
              color: style.color,
              size: style.size,
              z: nextZ(scene),
            }),
          ],
        });
        return;
      }
      case "shape": {
        const draft = draftFrom(g, world, event.shiftKey)!;
        const b = shapeBounds({ ...draft, size: 0 });
        if (Math.max(b.w, b.h) * view.zoom < 3) return;
        commit({ type: "put", shapes: [{ ...draft, id: newShapeId(), z: nextZ(scene) }] });
        return;
      }
      case "move":
        if (g.dx || g.dy) commit({ type: "move", ids: g.ids, dx: g.dx, dy: g.dy });
        return;
      case "erase":
        if (g.hits.size) commit({ type: "delete", ids: [...g.hits] });
        return;
    }
  };

  const onDoubleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!canEdit || tool !== "select") return;
    const world = screenToWorld(view, toScreen(event));
    const hit = shapeAt(scene, world, HIT_SLOP / view.zoom);
    if (hit && (hit.type === "text" || hit.type === "sticky")) return startEditing(hit, false);
    if (hit) return;
    const font = textFont(makeShape({ type: "text", size: style.size }));
    startEditing(
      makeShape({
        type: "text",
        x: world.x - TEXT_PAD,
        y: world.y - TEXT_PAD - font * 0.7,
        color: style.color,
        size: style.size,
        z: nextZ(scene),
        ...measureText("", font),
      }),
      true,
    );
  };

  /* --------------------------------------------------------------- keyboard -- */

  const zoomBy = (factor: number) => {
    autoFit.current = false;
    setView((v) => zoomAt(v, factor, { x: size.width / 2, y: size.height / 2 }));
  };

  const fit = () => {
    autoFit.current = false;
    setView(fitView(sceneBounds(scene), size.width, size.height));
  };

  const resetZoom = () => {
    autoFit.current = false;
    setView((v) => zoomAt(v, 1 / v.zoom, { x: size.width / 2, y: size.height / 2 }));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const onButton = target.tagName === "BUTTON";
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };

    if (mod) {
      if (key === "z") {
        handled();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        handled();
        redo();
      } else if (key === "a") {
        handled();
        setSelection(new Set(Object.keys(scene)));
        if (canEdit) setTool("select");
      } else if (key === "=" || key === "+") {
        handled();
        zoomBy(ZOOM_STEP);
      } else if (key === "-") {
        handled();
        zoomBy(1 / ZOOM_STEP);
      } else if (key === "0") {
        handled();
        resetZoom();
      }
      // Anything else (⌘K, ⌘P…) is the app's, so let it bubble.
      return;
    }
    // Plain keys never reach the editor or global shortcuts while the board has focus.
    event.stopPropagation();
    if (key === " ") {
      if (onButton) return;
      event.preventDefault();
      if (!event.repeat) setSpace(true);
      return;
    }
    if (key === "escape") {
      event.preventDefault();
      if (gesture.current) {
        gesture.current = null;
        setPreview(EMPTY);
        setPanning(false);
        publish(null);
      } else if (menu) setMenu(null);
      else if (selected.size) setSelection(new Set());
      else rootRef.current?.blur();
      return;
    }
    if (onButton && (key === "enter" || key === "tab")) return;
    if ((key === "delete" || key === "backspace") && canEdit) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (key.startsWith("arrow") && canEdit && selected.size) {
      event.preventDefault();
      const step = (event.shiftKey ? 10 : 1) / view.zoom;
      const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
      const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
      commit({ type: "move", ids: [...selected], dx, dy });
      return;
    }
    if (event.shiftKey && (event.code === "Digit1" || key === "!")) {
      event.preventDefault();
      fit();
      return;
    }
    if (key === "=" || key === "+") return zoomBy(ZOOM_STEP);
    if (key === "-") return zoomBy(1 / ZOOM_STEP);
    if (event.altKey || event.shiftKey) return;
    const next = TOOL_KEYS[key];
    if (next && (canEdit || next === "hand" || next === "select")) {
      event.preventDefault();
      setTool(next);
      setSelection(next === "select" ? selected : new Set());
    }
  };

  const onKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === " ") setSpace(false);
    if (!(event.metaKey || event.ctrlKey)) event.stopPropagation();
  };

  /* ----------------------------------------------------------------- render -- */

  const selectionBox = useMemo(() => {
    if (!selected.size) return null;
    return [...selected].map((id) => {
      const b = shapeBounds(scene[id]!);
      const moving = preview.offset?.ids.has(id);
      return {
        id,
        x: b.x + (moving ? preview.offset!.dx : 0),
        y: b.y + (moving ? preview.offset!.dy : 0),
        w: b.w,
        h: b.h,
      };
    });
  }, [selected, scene, preview.offset]);

  const cursor = panning
    ? "grabbing"
    : space || tool === "hand" || !canEdit
      ? "grab"
      : CURSORS[tool];
  const pad = 4 / view.zoom;
  const showGrid = view.zoom >= 0.35;
  const empty = !shapes.length && !preview.draft && !editing;

  return (
    <div
      ref={rootRef}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the board is a focusable drawing surface
      tabIndex={0}
      role="application"
      aria-roledescription="whiteboard"
      aria-label={canEdit ? "Whiteboard. Press P to draw, V to select." : "Whiteboard (view only)"}
      contentEditable={false}
      suppressContentEditableWarning
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSpace(false);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
      onCut={(event) => event.stopPropagation()}
      onDragStart={(event) => event.preventDefault()}
      className="easel-wb relative h-full w-full select-none overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] outline-none focus-visible:border-[var(--accent-ring)]"
    >
      <svg
        ref={svgRef}
        // BlockNote's `.bn-shadcn svg:not([class*=size-])` rule reverts width and height, which
        // beats `h-full w-full` and shrinks the surface to the 300x150 default; `size-full`
        // opts out of it and the inline size backs it up.
        className="absolute inset-0 block size-full"
        style={{
          width: "100%",
          height: "100%",
          touchAction: "none",
          cursor,
          fontFamily: "var(--font-sans)",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endGesture(event, false)}
        onPointerCancel={(event) => endGesture(event, true)}
        onLostPointerCapture={(event) => endGesture(event, true)}
        onPointerLeave={() => {
          if (!gesture.current) publish(null);
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(event) => event.preventDefault()}
        aria-hidden
      >
        <defs>
          <pattern
            id={`${uid}-grid`}
            width={24}
            height={24}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${-view.x * view.zoom} ${-view.y * view.zoom}) scale(${view.zoom})`}
          >
            <circle
              cx={12}
              cy={12}
              r={Math.min(2, 1 / view.zoom)}
              style={{ fill: "var(--border-strong)" }}
            />
          </pattern>
        </defs>
        {showGrid ? <rect width="100%" height="100%" fill={`url(#${uid}-grid)`} /> : null}
        <g transform={`scale(${view.zoom}) translate(${-view.x} ${-view.y})`}>
          <ShapesLayer
            shapes={shapes}
            offset={preview.offset}
            faded={preview.faded}
            hidden={editing && !editing.isNew ? editing.shape.id : null}
          />
          {peers.map((peer) =>
            peer.draft ? (
              <g key={`draft-${peer.id}`} opacity={0.6}>
                <ShapeView shape={peer.draft} faded={false} />
              </g>
            ) : null,
          )}
          {preview.draft ? <ShapeView shape={preview.draft} faded={false} /> : null}
          {selectionBox?.map((box) => (
            <rect
              key={`sel-${box.id}`}
              x={box.x - pad}
              y={box.y - pad}
              width={box.w + pad * 2}
              height={box.h + pad * 2}
              rx={3 / view.zoom}
              vectorEffect="non-scaling-stroke"
              style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 1.5 }}
            />
          ))}
          {preview.marquee ? (
            <rect
              x={preview.marquee.x}
              y={preview.marquee.y}
              width={preview.marquee.w}
              height={preview.marquee.h}
              vectorEffect="non-scaling-stroke"
              style={{ fill: "var(--accent-bg)", stroke: "var(--accent)", strokeWidth: 1 }}
            />
          ) : null}
        </g>
      </svg>

      {peers.map((peer) => {
        const s = worldToScreen(view, peer);
        if (s.x < -20 || s.y < -20 || s.x > size.width + 20 || s.y > size.height + 20) return null;
        return (
          <div
            key={peer.id}
            className="pointer-events-none absolute left-0 top-0 z-[2] flex items-start motion-safe:transition-transform motion-safe:duration-75"
            style={{ transform: `translate(${s.x}px, ${s.y}px)` }}
          >
            <svg
              width={14}
              height={18}
              viewBox="0 0 14 18"
              style={{ width: 14, height: 18 }}
              aria-hidden
            >
              <path
                d="M1 1v13.5l3.6-3.4 2.5 5.4 2.2-1-2.5-5.3H12z"
                style={{ fill: peer.color, stroke: "var(--bg-primary)", strokeWidth: 1.2 }}
              />
            </svg>
            <span
              className="mt-3 whitespace-nowrap rounded-[4px] px-1.5 py-[1px] text-[11px] font-medium leading-[16px] text-white"
              style={{ background: peer.color }}
            >
              {peer.name}
            </span>
          </div>
        );
      })}

      {editing ? (
        <TextEditor
          editing={editing}
          view={view}
          onChange={(value) => setEditing((prev) => (prev ? { ...prev, value } : prev))}
          onDone={finishEditing}
        />
      ) : null}

      {empty && canEdit ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-[var(--text-tertiary)]">
          Draw, add shapes or drop a sticky note
        </div>
      ) : null}
      {empty && !canEdit ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-[var(--text-tertiary)]">
          {sharedDoc ? "This whiteboard is empty" : "The whiteboard can’t be shown in this view"}
        </div>
      ) : null}

      {canEdit ? (
        <div
          data-wb-chrome
          className="absolute left-1/2 top-2 z-[3] max-w-[calc(100%-16px)] -translate-x-1/2"
        >
          <div
            role="toolbar"
            aria-label="Whiteboard tools"
            className={cn(panelClass, "easel-scroll flex items-center gap-0.5 overflow-x-auto p-1")}
          >
            {TOOLS.map((item) => (
              <ToolButton
                key={item.tool}
                label={`${item.label} (${item.key})`}
                active={tool === item.tool}
                onClick={() => {
                  setTool(item.tool);
                  if (item.tool !== "select") setSelection(new Set());
                }}
              >
                {item.icon}
              </ToolButton>
            ))}
            <Divider />
            <div className="relative" data-wb-menu>
              <ToolButton
                label="Colour and stroke"
                expanded={menu === "style"}
                active={menu === "style"}
                onClick={() => setMenu(menu === "style" ? null : "style")}
              >
                <span className="flex items-center gap-1">
                  <span
                    className="h-3.5 w-3.5 rounded-full ring-1 ring-[var(--border-strong)]"
                    style={{ background: inkVar(style.color) }}
                  />
                  <Palette size={14} />
                </span>
              </ToolButton>
            </div>
            <Divider />
            <ToolButton label="Undo (⌘Z)" disabled={!history.undo} onClick={undo}>
              <RotateCcw size={16} />
            </ToolButton>
            <ToolButton label="Redo (⇧⌘Z)" disabled={!history.redo} onClick={redo}>
              <RedoIcon />
            </ToolButton>
            <div className="relative" data-wb-menu>
              <ToolButton
                label="Clear board"
                disabled={!shapes.length}
                expanded={menu === "clear"}
                active={menu === "clear"}
                onClick={() => setMenu(menu === "clear" ? null : "clear")}
              >
                <Trash2 size={16} />
              </ToolButton>
            </div>
          </div>
          {menu === "style" ? (
            <StylePanel style={style} onChange={applyStyle} hasSelection={selected.size > 0} />
          ) : null}
          {menu === "clear" ? (
            <div
              data-wb-menu
              role="dialog"
              aria-label="Clear board"
              className={cn(
                panelClass,
                "absolute right-0 top-[calc(100%+6px)] w-[240px] p-3 text-[13px]",
              )}
            >
              <p className="mb-1 text-[14px] font-medium text-[var(--text-primary)]">
                Clear this board?
              </p>
              <p className="mb-3 text-[var(--text-secondary)] [text-wrap:pretty]">
                Everything on it is removed for everyone. You can undo this.
              </p>
              <div className="flex justify-end gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setMenu(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="dangerFill"
                  autoFocus
                  onClick={() => {
                    commit({ type: "clear" });
                    setSelection(new Set());
                    setMenu(null);
                    rootRef.current?.focus({ preventScroll: true });
                  }}
                >
                  Clear board
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        data-wb-chrome
        className={cn(panelClass, "absolute bottom-2 right-2 z-[3] flex items-center gap-0.5 p-1")}
        role="toolbar"
        aria-label="Zoom"
      >
        <ToolButton label="Zoom out (−)" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomOut size={16} />
        </ToolButton>
        <ToolButton
          label="Reset zoom to 100%"
          onClick={resetZoom}
          className="w-11 text-[12px] font-medium tabular-nums"
        >
          {Math.round(view.zoom * 100)}%
        </ToolButton>
        <ToolButton label="Zoom in (+)" onClick={() => zoomBy(ZOOM_STEP)}>
          <ZoomIn size={16} />
        </ToolButton>
        <ToolButton label="Fit to content (⇧1)" onClick={fit}>
          <Maximize size={16} />
        </ToolButton>
      </div>

      {!sharedDoc && canEdit ? (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[3] rounded-[8px] bg-[var(--bg-hover)] px-2 py-1 text-[12px] text-[var(--text-secondary)]">
          Not synced. Drawings here aren’t saved.
        </div>
      ) : null}
    </div>
  );
}

function StylePanel({
  style,
  onChange,
  hasSelection,
}: {
  style: Style;
  onChange: (patch: Partial<Style>) => void;
  hasSelection: boolean;
}) {
  return (
    <div
      data-wb-menu
      role="dialog"
      aria-label="Colour and stroke"
      className={cn(
        panelClass,
        "absolute left-1/2 top-[calc(100%+6px)] w-[228px] -translate-x-1/2 p-2.5",
      )}
    >
      <div className="mb-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
        {hasSelection ? "Selection colour" : "Colour"}
      </div>
      <div className="mb-2.5 grid grid-cols-9 gap-1">
        {WB_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={
              color === "default" ? "Default ink" : color[0]!.toUpperCase() + color.slice(1)
            }
            title={color === "default" ? "Default" : color[0]!.toUpperCase() + color.slice(1)}
            aria-pressed={style.color === color}
            onClick={() => onChange({ color })}
            className={cn(
              "h-[20px] w-[20px] rounded-full shadow-[inset_0_0_0_1px_var(--border)] outline-none ring-offset-2 ring-offset-[var(--bg-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]",
              style.color === color && "ring-2 ring-[var(--accent)]",
            )}
            style={{ background: inkVar(color) }}
          />
        ))}
      </div>
      <div className="mb-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">Stroke</div>
      <div className="flex items-center gap-1">
        {WB_SIZES.map((size, i) => (
          <ToolButton
            key={size}
            label={["Thin", "Medium", "Bold"][i]!}
            active={style.size === size}
            onClick={() => onChange({ size })}
            className="w-9"
          >
            <span
              className="w-5 rounded-full bg-current"
              style={{ height: Math.max(1.5, size * 0.75) }}
            />
          </ToolButton>
        ))}
        <span className="mx-1 h-5 w-px bg-[var(--border)]" aria-hidden />
        <ToolButton
          label={style.fill ? "Fill shapes: on" : "Fill shapes: off"}
          active={style.fill}
          onClick={() => onChange({ fill: !style.fill })}
          className="px-2 text-[12px]"
        >
          <span
            className="mr-1 h-3 w-3 rounded-[3px] border border-current"
            style={{ background: style.fill ? tintVar(style.color) : "transparent" }}
          />
          Fill
        </ToolButton>
      </div>
    </div>
  );
}

function TextEditor({
  editing,
  view,
  onChange,
  onDone,
}: {
  editing: Editing;
  view: View;
  onChange: (value: string) => void;
  onDone: (refocus: boolean) => void;
}) {
  const { shape, value } = editing;
  const sticky = shape.type === "sticky";
  const font = textFont(shape);
  const box = sticky ? { w: shape.w, h: shape.h } : measureText(value, font);
  const at = worldToScreen(view, shape);
  const pad = (sticky ? STICKY_PAD : TEXT_PAD) * view.zoom;
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      aria-label={sticky ? "Sticky note text" : "Text"}
      value={value}
      spellCheck
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => onDone(false)}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          onDone(true);
        }
      }}
      onKeyUp={(event) => event.stopPropagation()}
      className={cn(
        "absolute left-0 top-0 z-[2] resize-none overflow-hidden border-0 bg-transparent outline-none",
        sticky ? "rounded-[6px]" : "rounded-[2px] ring-1 ring-[var(--accent-ring)]",
      )}
      style={{
        transform: `translate(${at.x}px, ${at.y}px)`,
        width: Math.max(box.w, sticky ? 0 : 40) * view.zoom + (sticky ? 0 : font * view.zoom),
        height: box.h * view.zoom,
        padding: pad,
        fontSize: font * view.zoom,
        lineHeight: LINE_HEIGHT,
        fontFamily: "var(--font-sans)",
        color: sticky ? "var(--text-primary)" : inkVar(shape.color),
        background: sticky ? tintVar(stickyTint(shape.color)) : "transparent",
        whiteSpace: sticky ? "pre-wrap" : "pre",
      }}
    />
  );
}
