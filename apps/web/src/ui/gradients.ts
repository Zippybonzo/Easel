export const GRADIENTS: { id: string; css: string; name: string }[] = [
  { id: "slate", name: "Slate", css: "linear-gradient(135deg,#8e9eab 0%,#eef2f3 100%)" },
  { id: "ember", name: "Ember", css: "linear-gradient(135deg,#f83600 0%,#f9d423 100%)" },
  { id: "moss", name: "Moss", css: "linear-gradient(135deg,#134e5e 0%,#71b280 100%)" },
  { id: "dusk", name: "Dusk", css: "linear-gradient(135deg,#355c7d 0%,#c06c84 50%,#f67280 100%)" },
  { id: "ink", name: "Ink", css: "linear-gradient(135deg,#0f2027 0%,#203a43 50%,#2c5364 100%)" },
  { id: "peach", name: "Peach", css: "linear-gradient(135deg,#ffecd2 0%,#fcb69f 100%)" },
  { id: "iris", name: "Iris", css: "linear-gradient(135deg,#a18cd1 0%,#fbc2eb 100%)" },
  { id: "mint", name: "Mint", css: "linear-gradient(135deg,#d4fc79 0%,#96e6a1 100%)" },
  { id: "cobalt", name: "Cobalt", css: "linear-gradient(135deg,#2b5876 0%,#4e4376 100%)" },
  { id: "sand", name: "Sand", css: "linear-gradient(135deg,#e6dada 0%,#274046 100%)" },
  { id: "rose", name: "Rose", css: "linear-gradient(135deg,#ee9ca7 0%,#ffdde1 100%)" },
  { id: "aurora", name: "Aurora", css: "linear-gradient(135deg,#00c6ff 0%,#0072ff 100%)" },
];

export const gradientCss = (id: string): string =>
  GRADIENTS.find((g) => g.id === id)?.css ?? GRADIENTS[0]!.css;

export type CoverCredit = { source: "unsplash"; name: string; url: string };
export type CoverValue =
  | { type: "gradient"; id: string; position?: number }
  | { type: "file"; fileId: string; position?: number }
  | { type: "external"; url: string; position?: number; credit?: CoverCredit }
  | null;
