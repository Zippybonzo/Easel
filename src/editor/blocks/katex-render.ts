import katex from "katex";
import "katex/dist/katex.min.css";

export function renderKatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode, throwOnError: false, output: "html" });
  } catch (e) {
    const message = String((e as Error).message).replace(
      /[&<>"']/g,
      (c) => `&#${c.charCodeAt(0)};`,
    );
    return `<span style="color:var(--danger)">${message}</span>`;
  }
}
