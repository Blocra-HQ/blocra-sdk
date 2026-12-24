// Chart rules from BlocRA's DESIGN.md §7 (Power BI style): one accent, thin
// marks, a faint grid, compact numbers. Colours are CSS variables with Apple
// system colour fallbacks, so a host page can restyle them:
//
//   .my-app { --blocra-blue: #0a84ff; --blocra-grid: #3a3a3c; --blocra-muted: #98989d; }

const v = (name: string, fallback: string) => `var(--blocra-${name}, ${fallback})`;

export const COLORS = {
  blue: v("blue", "#007aff"),
  orange: v("orange", "#ff9500"),
  indigo: v("indigo", "#5856d6"),
  teal: v("teal", "#30b0c7"),
  pink: v("pink", "#ff2d55"),
  yellow: v("yellow", "#ffcc00"),
  cyan: v("cyan", "#32ade6"),
  purple: v("purple", "#af52de"),
  green: v("green", "#34c759"),
  red: v("red", "#ff3b30"),
  grid: v("grid", "rgba(60, 60, 67, 0.18)"),
  muted: v("muted", "rgba(60, 60, 67, 0.6)"),
  text: v("text", "currentColor"),
  surface: v("surface", "transparent"),
  tooltip: v("tooltip", "rgba(28, 28, 30, 0.92)"),
} as const;

/** Series in a fixed order: the accent, a contrasting warm, then cooler tones. */
export const SERIES = [COLORS.blue, COLORS.orange, COLORS.indigo, COLORS.teal, COLORS.pink, COLORS.yellow, COLORS.cyan, COLORS.purple, COLORS.green, COLORS.red];

export const FONT = v("font", "-apple-system, BlinkMacSystemFont, 'Inter Variable', Inter, 'Segoe UI', sans-serif");

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** 1.2K, 3.4M; small values keep up to 2 significant digits. */
export function compactNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1000) return compact.format(n);
  if (Math.abs(n) > 0 && Math.abs(n) < 1) return Number(n.toPrecision(2)).toString();
  return Number(n.toFixed(2)).toString();
}

/** About `count` round tick values covering [min, max], always including 0 when the data is non-negative. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min > 0) min = 0;
  if (max === min) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) out.push(Number(t.toPrecision(12)));
  return out;
}

/** Indexes of category labels to show so they sit at least `minGap` px apart (first and last kept when they fit). */
export function labelIndexes(n: number, plotWidth: number, minGap = 40): number[] {
  if (n <= 0) return [];
  const every = Math.max(1, Math.ceil((minGap * n) / Math.max(plotWidth, 1)));
  const out: number[] = [];
  for (let i = 0; i < n; i += every) out.push(i);
  return out;
}
