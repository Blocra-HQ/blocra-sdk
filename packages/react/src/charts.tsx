// Line and bar charts in plain SVG, no chart library. They follow BlocRA's
// chart rules: straight 1.75 px lines with no dots (a small dot on hover),
// a flat 10% area, columns at most 28 px wide with a 2 px top radius, one
// faint horizontal grid, a hairline baseline, about four compact value ticks,
// and one grey line when there is no data.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { COLORS, FONT, SERIES, compactNumber, labelIndexes, niceTicks } from "./theme.js";

export type Datum = Record<string, unknown>;

export interface ChartProps<T extends Datum = Datum> {
  data: T[];
  /** Key of the category / time label. */
  x: keyof T & string;
  /** Key(s) of the numeric series. One series is blue; a second is orange. */
  y: (keyof T & string) | (keyof T & string)[];
  /** Series names for the legend and tooltip (default: the keys). */
  names?: Partial<Record<keyof T & string, string>>;
  /** Panel title (13 px semibold) and one grey description line. */
  title?: ReactNode;
  description?: ReactNode;
  /** Plot height in px. Default 220. */
  height?: number;
  /** Label for x values (axis and tooltip). */
  formatX?: (value: unknown) => string;
  /** Format for values (ticks and tooltip). Default: compact numbers. */
  formatY?: (value: number) => string;
  /** Shown in the plot area when there is no data. */
  emptyText?: string;
  className?: string;
  style?: CSSProperties;
  /** Width used before the first measurement (and on the server). Default 600. */
  initialWidth?: number;
}

export interface LineChartProps<T extends Datum = Datum> extends ChartProps<T> {
  /** Draw a flat 10% fill under the line. */
  area?: boolean;
}

export interface BarChartProps<T extends Datum = Datum> extends ChartProps<T> {
  /** Stack the series instead of grouping them. */
  stacked?: boolean;
}

const M = { top: 8, right: 8, bottom: 22, left: 40 };
const tickStyle: CSSProperties = { fontSize: 11, fill: COLORS.muted, fontVariantNumeric: "tabular-nums" };

function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(120, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

function Panel(props: { title?: ReactNode; description?: ReactNode; legend?: { name: string; color: string }[]; className?: string; style?: CSSProperties; children: ReactNode }) {
  const { title, description, legend } = props;
  return (
    <figure className={props.className} style={{ margin: 0, fontFamily: FONT, color: COLORS.text, background: COLORS.surface, ...props.style }}>
      {(title || description || (legend && legend.length > 1)) && (
        <figcaption style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
          <div>
            {title && <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>{title}</div>}
            {description && <div style={{ fontSize: 12, color: COLORS.muted, lineHeight: 1.45 }}>{description}</div>}
          </div>
          {legend && legend.length > 1 && (
            <div style={{ display: "flex", gap: 12, fontSize: 11, color: COLORS.muted, whiteSpace: "nowrap" }}>
              {legend.map((l) => (
                <span key={l.name} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span style={{ width: 12, height: 2, borderRadius: 1, background: l.color }} />
                  {l.name}
                </span>
              ))}
            </div>
          )}
        </figcaption>
      )}
      {props.children}
    </figure>
  );
}

function Tooltip(props: { left: number; top: number; flip: boolean; title: string; rows: { name: string; color: string; value: string }[] }) {
  return (
    <div
      role="tooltip"
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        transform: props.flip ? "translateX(calc(-100% - 10px))" : "translateX(10px)",
        pointerEvents: "none",
        background: COLORS.tooltip,
        color: "#fff",
        borderRadius: 8,
        padding: "6px 8px",
        fontSize: 11,
        lineHeight: 1.5,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
        boxShadow: "0 4px 16px rgba(0,0,0,0.18)",
      }}
    >
      <div style={{ opacity: 0.75 }}>{props.title}</div>
      {props.rows.map((r) => (
        <div key={r.name} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 2, background: r.color }} />
          <span style={{ opacity: 0.85 }}>{r.name}</span>
          <span style={{ marginLeft: "auto", paddingLeft: 10, fontWeight: 600 }}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

interface Prepared {
  keys: string[];
  names: string[];
  colors: string[];
  values: (number | null)[][];
  labels: string[];
  empty: boolean;
}

function prepare<T extends Datum>(p: ChartProps<T>): Prepared {
  const keys = (Array.isArray(p.y) ? p.y : [p.y]) as string[];
  const fx = p.formatX ?? ((v: unknown) => (v === null || v === undefined ? "" : String(v)));
  const values = keys.map((k) => p.data.map((d) => num(d[k])));
  return {
    keys,
    names: keys.map((k) => (p.names as Record<string, string> | undefined)?.[k] ?? k),
    colors: keys.map((_, i) => SERIES[i % SERIES.length]),
    values,
    labels: p.data.map((d) => fx(d[p.x])),
    empty: !p.data.length || values.every((s) => s.every((v) => v === null)),
  };
}

function Frame(props: {
  p: ChartProps;
  prep: Prepared;
  width: number;
  height: number;
  ticks: number[];
  yOf: (v: number) => number;
  xOf: (i: number) => number;
  plotW: number;
  children: ReactNode;
}) {
  const { p, prep, height, ticks, yOf, xOf, plotW } = props;
  const fy = p.formatY ?? compactNumber;
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={M.left} x2={M.left + plotW} y1={yOf(t)} y2={yOf(t)} stroke={COLORS.grid} strokeOpacity={t === ticks[0] ? 1 : 0.6} />
          <text x={M.left - 6} y={yOf(t)} dy="0.32em" textAnchor="end" style={tickStyle}>
            {fy(t)}
          </text>
        </g>
      ))}
      {labelIndexes(prep.labels.length, plotW).map((i) => (
        <text key={i} x={xOf(i)} y={height - 6} textAnchor="middle" style={tickStyle}>
          {prep.labels[i]}
        </text>
      ))}
      {props.children}
    </>
  );
}

function Empty({ height, text }: { height: number; text: string }) {
  return (
    <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: COLORS.muted }}>{text}</div>
  );
}

function useHover() {
  const [hover, setHover] = useState<number | null>(null);
  return [hover, setHover] as const;
}

/** A line (or area) chart over categories or time buckets. Gaps in the data are gaps in the line. */
export function LineChart<T extends Datum>(props: LineChartProps<T>) {
  const height = props.height ?? 220;
  const [ref, width] = useWidth(props.initialWidth ?? 600);
  const [hover, setHover] = useHover();
  const prep = useMemo(() => prepare(props as ChartProps<T>), [props.data, props.x, props.y, props.names, props.formatX]); // eslint-disable-line react-hooks/exhaustive-deps
  const fy = props.formatY ?? compactNumber;
  const legend = prep.names.map((name, i) => ({ name, color: prep.colors[i] }));
  const plotW = width - M.left - M.right;
  const plotH = height - M.top - M.bottom;
  const all = prep.values.flat().filter((v): v is number => v !== null);
  const ticks = niceTicks(Math.min(...all, 0), Math.max(...all, 0));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const n = prep.labels.length;
  const xOf = (i: number) => M.left + (n <= 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const yOf = (v: number) => M.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;

  const paths = prep.values.map((series) => {
    let line = "";
    let area = "";
    let run: [number, number][] = [];
    const close = () => {
      if (!run.length) return;
      line += run.map(([x, y], j) => `${j ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
      const base = yOf(Math.max(lo, 0)).toFixed(1);
      area += `M${run[0][0].toFixed(1)},${base}` + run.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join("") + `L${run[run.length - 1][0].toFixed(1)},${base}Z`;
      run = [];
    };
    series.forEach((v, i) => (v === null ? close() : run.push([xOf(i), yOf(v)])));
    close();
    return { line, area };
  });

  return (
    <Panel title={props.title} description={props.description} legend={legend} className={props.className} style={props.style}>
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {prep.empty ? (
          <Empty height={height} text={props.emptyText ?? "No data yet"} />
        ) : (
          <>
            <svg
              width={width}
              height={height}
              role="img"
              aria-label={typeof props.title === "string" ? props.title : "Line chart"}
              style={{ display: "block", overflow: "visible", fontFamily: "inherit" }}
              onMouseLeave={() => setHover(null)}
              onMouseMove={(e) => {
                const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
                const x = e.clientX - rect.left - M.left;
                setHover(n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((x / plotW) * (n - 1)))));
              }}
            >
              <Frame p={props as ChartProps} prep={prep} width={width} height={height} ticks={ticks} yOf={yOf} xOf={xOf} plotW={plotW}>
                {paths.map((d, s) => (
                  <g key={prep.keys[s]}>
                    {props.area && <path d={d.area} fill={prep.colors[s]} fillOpacity={0.1} stroke="none" />}
                    <path d={d.line} fill="none" stroke={prep.colors[s]} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
                  </g>
                ))}
                {hover !== null && (
                  <g>
                    <line x1={xOf(hover)} x2={xOf(hover)} y1={M.top} y2={M.top + plotH} stroke={COLORS.grid} />
                    {prep.values.map((s, k) =>
                      s[hover] === null ? null : <circle key={k} cx={xOf(hover)} cy={yOf(s[hover] as number)} r={3.5} fill={prep.colors[k]} stroke="#fff" strokeWidth={2} />,
                    )}
                  </g>
                )}
              </Frame>
            </svg>
            {hover !== null && (
              <Tooltip
                left={xOf(hover)}
                top={M.top}
                flip={xOf(hover) > width * 0.66}
                title={prep.labels[hover]}
                rows={prep.values.map((s, k) => ({ name: prep.names[k], color: prep.colors[k], value: s[hover] === null ? "—" : fy(s[hover] as number) }))}
              />
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

/** Columns per category (grouped, or stacked with `stacked`). */
export function BarChart<T extends Datum>(props: BarChartProps<T>) {
  const height = props.height ?? 220;
  const [ref, width] = useWidth(props.initialWidth ?? 600);
  const [hover, setHover] = useHover();
  const prep = useMemo(() => prepare(props as ChartProps<T>), [props.data, props.x, props.y, props.names, props.formatX]); // eslint-disable-line react-hooks/exhaustive-deps
  const fy = props.formatY ?? compactNumber;
  const legend = prep.names.map((name, i) => ({ name, color: prep.colors[i] }));
  const plotW = width - M.left - M.right;
  const plotH = height - M.top - M.bottom;
  const n = prep.labels.length;
  const totals = prep.labels.map((_, i) => prep.values.reduce((sum, s) => sum + Math.max(0, s[i] ?? 0), 0));
  const all = props.stacked ? totals : prep.values.flat().filter((v): v is number => v !== null);
  const ticks = niceTicks(Math.min(...all, 0), Math.max(...all, 0));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const band = plotW / Math.max(n, 1);
  const xOf = (i: number) => M.left + band * (i + 0.5);
  const yOf = (v: number) => M.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const groups = props.stacked ? 1 : prep.keys.length;
  const barW = Math.max(1, Math.min(28, (band * 0.72) / groups - (groups > 1 ? 2 : 0)));

  /** A column with a 2 px radius on its top corners only. */
  const column = (x: number, y0: number, y1: number, rounded: boolean) => {
    // A negative value hangs below the baseline, square-ended.
    if (y1 > y0) return `M${x},${y0}H${x + barW}V${y1}H${x}Z`;
    const h = y0 - y1;
    const r = rounded ? Math.min(2, h, barW / 2) : 0;
    return `M${x},${y0}V${y1 + r}${r ? `Q${x},${y1} ${x + r},${y1}` : ""}H${x + barW - r}${r ? `Q${x + barW},${y1} ${x + barW},${y1 + r}` : ""}V${y0}Z`;
  };

  return (
    <Panel title={props.title} description={props.description} legend={legend} className={props.className} style={props.style}>
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {prep.empty ? (
          <Empty height={height} text={props.emptyText ?? "No data yet"} />
        ) : (
          <>
            <svg
              width={width}
              height={height}
              role="img"
              aria-label={typeof props.title === "string" ? props.title : "Bar chart"}
              style={{ display: "block", overflow: "visible", fontFamily: "inherit" }}
              onMouseLeave={() => setHover(null)}
              onMouseMove={(e) => {
                const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
                setHover(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - rect.left - M.left) / band))));
              }}
            >
              <Frame p={props as ChartProps} prep={prep} width={width} height={height} ticks={ticks} yOf={yOf} xOf={xOf} plotW={plotW}>
                {hover !== null && <rect x={M.left + band * hover} y={M.top} width={band} height={plotH} fill={COLORS.grid} fillOpacity={0.35} />}
                {prep.labels.map((_, i) => {
                  if (props.stacked) {
                    let acc = 0;
                    const top = prep.values.reduce((last, s, k) => ((s[i] ?? 0) > 0 ? k : last), -1);
                    return (
                      <g key={i}>
                        {prep.values.map((s, k) => {
                          const v = Math.max(0, s[i] ?? 0);
                          if (!v) return null;
                          const d = column(xOf(i) - barW / 2, yOf(acc), yOf(acc + v), k === top);
                          acc += v;
                          return <path key={k} d={d} fill={prep.colors[k]} />;
                        })}
                      </g>
                    );
                  }
                  const start = xOf(i) - (groups * barW + (groups - 1) * 2) / 2;
                  return (
                    <g key={i}>
                      {prep.values.map((s, k) =>
                        s[i] === null ? null : (
                          <path key={k} d={column(start + k * (barW + 2), yOf(Math.max(lo, 0)), yOf(s[i] as number), true)} fill={prep.colors[k]} />
                        ),
                      )}
                    </g>
                  );
                })}
              </Frame>
            </svg>
            {hover !== null && (
              <Tooltip
                left={xOf(hover)}
                top={M.top}
                flip={xOf(hover) > width * 0.66}
                title={prep.labels[hover]}
                rows={prep.values.map((s, k) => ({ name: prep.names[k], color: prep.colors[k], value: s[hover] === null ? "—" : fy(s[hover] as number) }))}
              />
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
