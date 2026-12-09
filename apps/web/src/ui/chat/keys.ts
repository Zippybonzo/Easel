/**
 * True while an input method is composing text (Japanese, Chinese, Korean and so on). The Enter
 * that confirms a composition is not a send, so handlers that submit on Enter check this first.
 * Safari fires the keydown after compositionend with keyCode 229, so that is checked too.
 */
export function isComposingKey(e: {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}): boolean {
  const native = e.nativeEvent;
  return !!(
    e.isComposing ||
    native?.isComposing ||
    e.keyCode === 229 ||
    native?.keyCode === 229
  );
}
