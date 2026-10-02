# UI tokens

All tokens live in `src/ui/tokens.css` and are the only place colour, spacing or shadow values
are defined. Dark values are set on `:root[data-theme="dark"]`; a script in the root layout
stamps `data-theme` before paint so there is no flash.

## Colour

| Token | Light | Dark |
|---|---|---|
| `--text-primary` | `rgb(55,53,47)` | `rgba(255,255,255,0.81)` |
| `--text-secondary` | `rgba(55,53,47,0.65)` | `rgba(255,255,255,0.443)` |
| `--text-tertiary` | `rgba(55,53,47,0.45)` | `rgba(255,255,255,0.282)` |
| `--bg-primary` | `#ffffff` | `#191919` |
| `--bg-sidebar` | `#f7f7f5` | `#202020` |
| `--bg-hover` | `rgba(55,53,47,0.08)` | `rgba(255,255,255,0.055)` |
| `--bg-active` | `rgba(55,53,47,0.12)` | `rgba(255,255,255,0.103)` |
| `--border` | `rgba(55,53,47,0.09)` | `rgba(255,255,255,0.094)` |
| `--accent` | `rgb(35,131,226)` | same |
| `--selection` | `rgba(35,131,226,0.28)` | `rgba(35,131,226,0.35)` |
| `--search-highlight` | `rgba(255,196,0,0.42)` | `rgba(255,196,0,0.3)` |

Ten named colours each have a text token (`--color-text-blue`), a block background token
(`--color-bg-blue`) and a chip token (`--chip-blue`): default, gray, brown, orange, yellow,
green, blue, purple, pink, red.

## Type

| Use | Size / weight |
|---|---|
| Page title | 40px / 700 |
| Heading 1 | 30px / 600, 2em top margin |
| Heading 2 | 24px / 600, 1.4em top margin |
| Heading 3 | 20px / 600, 1em top margin |
| Body | 16px / 1.5 |
| Small text mode | 14px |
| Sidebar, properties | 14px |
| Captions, hints | 12px |

Fonts: `--font-sans` (Inter, loaded by `next/font` and exposed as `--font-inter`), `--font-serif` (Georgia fallback), `--font-mono`.

## Layout

`--editor-width: 708px`, `--sidebar-width: 240px` (drag 180–480), `--topbar-height: 45px`,
`--panel-width: 380px`. Sidebar and menu rows are 30px tall. Block padding is 3px vertical with a 1px top margin. The drag handle
and `+` sit at `left: -44px` and fade in over 100ms.

## Radius and shadow

`--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`. Buttons, inputs and menu rows are
6px, popovers, menus and the editor's floating toolbars are 10px, dialogs are 14px, and chips
and checkboxes stay at 3-4px. Nested radii shrink with the padding between them, so a menu
with 4px padding has 10px corners around 6px rows.
`--shadow-popover` is a soft three-layer shadow (hairline ring, tight contact shadow, wide
diffuse shadow); `--shadow-card` and `--shadow-card-hover` are the board and gallery card
shadows.

## Motion

Reveals are 100–200ms ease-out and nothing bounces. Hover backgrounds ease in over
`--dur-hover` (90ms). Menus animate `opacity 0→1` with
`scale .96→1` over 100ms; modals fade and rise 12px over 150ms; panels slide in 150ms.
Hover states never move layout — space is always reserved. Everything is disabled under
`prefers-reduced-motion`.

## Icons

Import UI icons from `@/ui/icons` (Lucide-style names, Phosphor glyphs underneath). Sizes 14,
15 and 16 all draw the glyph at its 16px design scale, hinted onto the pixel grid; line glyphs
are 1px on 1x screens and 1.5px on 2x screens. Icons inherit `currentColor`; don't tune
`strokeWidth` per call site. View layouts and property types render through
`<Icon name="view.*">` / `<Icon name="prop.*">` (see `src/database/ui/layout-meta.ts`); any
other `<Icon name>` is an icon someone picked and loads from Lucide. To add a Phosphor glyph,
reference `ph.<Name>_<weight>` in `src/ui/icons.tsx` and run
`pnpm exec tsx scripts/build-icons.ts`; otherwise add the name to the Lucide fallback block at
the bottom of that file.

## Accessibility

Focus rings are 2px accent with a 2px offset. Tables use `role="grid"`, the sidebar uses
`role="tree"`, toasts are in a live region. Text tokens meet 4.5:1 in both themes.
