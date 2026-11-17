/**
 * A view tab asks for its layout's code when it is pointed at or focused, so a layout the
 * database surface does not fetch up front (see HEAVY_LAYOUTS there) is ready by the click.
 * The surface owns the loaders and registers them here, which keeps the tab strip from
 * importing the surface and its views.
 */
let loader: ((layout: string) => void) | null = null;

export function provideLayoutLoader(load: (layout: string) => void): void {
  loader = load;
}

export function preloadLayout(layout: string): void {
  loader?.(layout);
}
