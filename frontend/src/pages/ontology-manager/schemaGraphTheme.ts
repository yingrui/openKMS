/**
 * Colours for the schema graph, read from the design tokens at paint time.
 *
 * A `<canvas>` cannot use `var(--color-*)`, so the tokens are read once per theme and passed down. Before this the
 * graph had its own palette: one hue per node by index (so colour said nothing), and a fixed light canvas — a white
 * slab in dark mode. Three colours now, one per kind, taken from the system so both themes work.
 */
export interface SchemaGraphPalette {
  surface: string;
  border: string;
  borderStrong: string;
  text: string;
  muted: string;
  accent: string;
  accentSubtle: string;
  /** Object types, functions, actions — the three kinds a node can be. */
  objectColor: string;
  functionColor: string;
  actionColor: string;
}

/**
 * `theme` is the cache key: the tokens are read from computed style, which `<html data-theme>` has already updated.
 * Passing it in keeps the caller's `useMemo` honest about what makes the palette change.
 */
export function readSchemaGraphPalette(theme: string): SchemaGraphPalette {
  void theme;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    surface: read('--color-bg-elevated', '#ffffff'),
    border: read('--color-border', '#e8e6e1'),
    borderStrong: read('--color-border-strong', '#d4d1c9'),
    text: read('--color-text', '#2c2925'),
    muted: read('--color-text-muted', '#8a8379'),
    accent: read('--color-accent', '#0d9488'),
    accentSubtle: read('--color-accent-subtle', '#f0fdfa'),
    objectColor: read('--color-accent', '#0d9488'),
    functionColor: read('--color-ontology-source', '#6d28d9'),
    actionColor: read('--color-warning', '#d97706'),
  };
}

/** `#rrggbb` (or `#rgb`) plus an alpha, as an `rgba()` string the canvas accepts. */
export function withAlpha(color: string, alpha: number): string {
  const hex = color.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!short && !long) return hex;
  const [r, g, b] = short
    ? short.slice(1, 4).map((c) => parseInt(c + c, 16))
    : long!.slice(1, 4).map((c) => parseInt(c, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function kindColor(palette: SchemaGraphPalette, kind: string | undefined): string {
  if (kind === 'function') return palette.functionColor;
  if (kind === 'action') return palette.actionColor;
  return palette.objectColor;
}
