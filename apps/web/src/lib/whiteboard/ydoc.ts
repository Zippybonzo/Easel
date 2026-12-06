import * as Y from "yjs";
import { type Scene, type SceneOp, type Shape, opWrites, sanitizeShape } from "./model";

export { whiteboardBlockIds } from "./model";

/**
 * Whiteboards live beside the editor's `document` fragment in the page's Y.Doc:
 *
 *   doc.getMap("whiteboards")  blockId → Y.Map(shapeId → Shape as a plain JSON object)
 *
 * Each shape is its own map entry, so two people editing different shapes merge cleanly
 * and committing a stroke is one small update. Edits to the same shape are last-writer-wins.
 */
export const WHITEBOARDS = "whiteboards";

/** Transaction origin for creating a board: never tracked by anyone's undo manager. */
export const BOARD_INIT_ORIGIN = "whiteboard:init";

export type Board = Y.Map<Shape>;

export const boardsOf = (doc: Y.Doc): Y.Map<Board> => doc.getMap<Board>(WHITEBOARDS);

export function getBoard(doc: Y.Doc, blockId: string): Board | null {
  const board = boardsOf(doc).get(blockId);
  return board instanceof Y.Map ? board : null;
}

/**
 * Create the board on first write, not on mount, so two peers merely viewing a new block
 * never race to create competing maps.
 */
export function ensureBoard(doc: Y.Doc, blockId: string): Board {
  const existing = getBoard(doc, blockId);
  if (existing) return existing;
  const board: Board = new Y.Map();
  doc.transact(() => boardsOf(doc).set(blockId, board), BOARD_INIT_ORIGIN);
  return board;
}

export function readBoard(board: Board | null): Scene {
  const scene: Scene = {};
  if (!board) return scene;
  board.forEach((value, key) => {
    const shape = sanitizeShape(value, key);
    if (shape) scene[shape.id] = shape;
  });
  return scene;
}

/** Apply a scene op as per-shape map writes in one transaction. Returns whether anything changed. */
export function applyBoardOp(doc: Y.Doc, blockId: string, op: SceneOp, origin: unknown): boolean {
  const current = readBoard(getBoard(doc, blockId));
  const writes = opWrites(current, op);
  if (!writes.length) return false;
  const board = ensureBoard(doc, blockId);
  doc.transact(() => {
    for (const [id, shape] of writes) {
      if (shape) board.set(id, { ...shape });
      else board.delete(id);
    }
  }, origin);
  return true;
}

/** Every board in the doc, sanitised. */
export function readAllBoards(doc: Y.Doc): Map<string, Shape[]> {
  const out = new Map<string, Shape[]>();
  boardsOf(doc).forEach((board, blockId) => {
    if (!(board instanceof Y.Map)) return;
    const shapes = Object.values(readBoard(board));
    if (shapes.length) out.set(blockId, shapes);
  });
  return out;
}

/** Decode a stored Yjs state and pull out its boards; tolerant of junk input. */
/** Stored Yjs state as D1 or drizzle may hand it back: bytes, a buffer or a number array. */
export type StoredState = Uint8Array | ArrayBuffer | ArrayLike<number> | null | undefined;

const toBytes = (state: StoredState): Uint8Array | null => {
  if (!state) return null;
  const bytes =
    state instanceof Uint8Array
      ? state
      : state instanceof ArrayBuffer
        ? new Uint8Array(state)
        : Array.isArray(state) || typeof (state as ArrayLike<number>).length === "number"
          ? Uint8Array.from(state as ArrayLike<number>)
          : null;
  return bytes?.byteLength ? bytes : null;
};

export function boardsFromState(state: StoredState): Map<string, Shape[]> {
  const bytes = toBytes(state);
  if (!bytes) return new Map();
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return readAllBoards(doc);
  } catch {
    return new Map();
  } finally {
    doc.destroy();
  }
}

/**
 * A fresh Yjs state holding only the boards of `state` (no editor content, no history),
 * for seeding a copied page. Null when there is nothing to carry over.
 */
export function boardsOnlyState(state: StoredState, blockIds?: Set<string>): Uint8Array | null {
  const boards = boardsFromState(state);
  if (!boards.size) return null;
  const doc = new Y.Doc();
  try {
    let wrote = false;
    doc.transact(() => {
      const root = boardsOf(doc);
      for (const [blockId, shapes] of boards) {
        if (blockIds && !blockIds.has(blockId)) continue;
        const board: Board = new Y.Map();
        for (const shape of shapes) board.set(shape.id, shape);
        root.set(blockId, board);
        wrote = true;
      }
    });
    return wrote ? Y.encodeStateAsUpdate(doc) : null;
  } finally {
    doc.destroy();
  }
}
