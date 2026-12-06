import type { Format, Language, Shape, Tone, WritingAction } from "./actions";
import type { AiTarget, CaretTarget } from "./context";
import type { AiKeys } from "./plugin";

/**
 * One per editor: how the slash menu, the formatting toolbar, the keyboard and blocks ask the
 * AI layer to open, without importing it. The layer (src/editor/ai/layer.tsx) listens while
 * it is mounted, which is only while the person can use AI on this page.
 */

export type RunSpec = {
  action: WritingAction;
  tone?: Tone;
  language?: Language;
  format?: Format;
  shape?: Shape;
  instruction?: string;
};

export type AiOpenRequest =
  | { mode: "write"; target: AiTarget; run?: RunSpec; prompt?: string }
  | { mode: "image"; target: CaretTarget; prompt?: string }
  | { mode: "image-edit"; blockId: string };

type Listener = (request: AiOpenRequest) => void;

export class AiController {
  /** Set by the layer while AI is usable here; the editor's key handling reads it. */
  keys: AiKeys | null = null;
  private listener: Listener | null = null;

  /** Whether anything is listening, so menus only offer what will open. */
  get ready(): boolean {
    return !!this.listener;
  }

  listen(listener: Listener): () => void {
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  open(request: AiOpenRequest): boolean {
    if (!this.listener) return false;
    this.listener(request);
    return true;
  }
}

const controllers = new WeakMap<object, AiController>();

export function aiController(editor: object): AiController {
  let controller = controllers.get(editor);
  if (!controller) {
    controller = new AiController();
    controllers.set(editor, controller);
  }
  return controller;
}
