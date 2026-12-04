import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Crosshair, Hand, Maximize2, Minus, Plus } from "lucide-react";
import type { BinaryArray } from "../../../packages/contracts";
import { relativeDB } from "../../../packages/contracts";

export type Bounds = { x0: number; x1: number; y0: number; y1: number };
export type Palette = "viridis" | "gray" | "thermal";
export type Cursor = { x: number; y: number; value?: number };
export const values = (array: BinaryArray) => new Float32Array(array.buffer);
export function peakValue(data: ArrayLike<number>) {
  let max = 0;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
  return max;
}
const VIRIDIS = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];
const THERMAL = [
  [0, 0, 4],
  [76, 16, 104],
  [182, 55, 81],
  [251, 135, 35],
  [252, 255, 164],
];
function colour(t: number, palette: Palette, signed = false) {
  t = Math.max(0, Math.min(1, t));
  if (signed)
    return t < 0.5
      ? [
          Math.round(36 + t * 438),
          Math.round(93 + t * 324),
          Math.round(178 + t * 154),
        ]
      : [
          255,
          Math.round(255 - (t - 0.5) * 370),
          Math.round(255 - (t - 0.5) * 398),
        ];
  if (palette === "gray") return [t * 255, t * 255, t * 255];
  const list = palette === "thermal" ? THERMAL : VIRIDIS;
  const f = t * (list.length - 1),
    i = Math.min(list.length - 2, Math.floor(f));
  return list[i].map((v, k) => Math.round(v + (list[i + 1][k] - v) * (f - i)));
}
function writeColour(
  t: number,
  palette: Palette,
  signed: boolean,
  out: Uint8ClampedArray,
  off: number,
) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  if (signed) {
    if (t < 0.5) {
      out[off] = Math.round(36 + t * 438);
      out[off + 1] = Math.round(93 + t * 324);
      out[off + 2] = Math.round(178 + t * 154);
    } else {
      out[off] = 255;
      out[off + 1] = Math.round(255 - (t - 0.5) * 370);
      out[off + 2] = Math.round(255 - (t - 0.5) * 398);
    }
  } else if (palette === "gray") {
    const g = Math.round(t * 255);
    out[off] = g;
    out[off + 1] = g;
    out[off + 2] = g;
  } else {
    const list = palette === "thermal" ? THERMAL : VIRIDIS;
    const f = t * (list.length - 1);
    const i = Math.min(list.length - 2, Math.floor(f));
    const frac = f - i;
    const c0 = list[i];
    const c1 = list[i + 1];
    out[off] = Math.round(c0[0] + (c1[0] - c0[0]) * frac);
    out[off + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * frac);
    out[off + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * frac);
  }
  out[off + 3] = 255;
}
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 400 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.max(200, width), height: Math.max(120, height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}
function ticks(low: number, high: number, count = 5) {
  const raw = Math.max(1e-9, high - low) / count,
    scale = 10 ** Math.floor(Math.log10(raw || 1)),
    fraction = raw / scale;
  const step =
    (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * scale;
  const result: number[] = [];
  for (let x = Math.ceil(low / step) * step; x <= high + step * 1e-7; x += step)
    result.push(Math.abs(x) < step * 1e-7 ? 0 : x);
  return result;
}
function tickLabel(value: number, span: number) {
  if (Math.abs(value) >= 10000 || (value !== 0 && Math.abs(value) < 0.001))
    return value.toExponential(1);
  return value
    .toFixed(Math.max(0, Math.min(4, 2 - Math.floor(Math.log10(span || 1)))))
    .replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

export function RasterPlot({
  array,
  domain,
  title,
  xLabel,
  yLabel,
  display = "db",
  floor = -40,
  palette = "viridis",
  truth = [],
  truthRadius,
  peak,
  detections,
  selection,
  onPick,
  onCursor,
  reset = 0,
  showCrosshair = true,
}: {
  array: BinaryArray;
  domain: Bounds;
  title: string;
  xLabel: string;
  yLabel: string;
  display?: "db" | "linear" | "signed";
  floor?: number;
  palette?: Palette;
  truth?: [number, number][];
  truthRadius?: number;
  peak?: [number, number];
  detections?: import("../../../packages/contracts").PeakEvaluation;
  selection?: [number, number];
  onPick?: (x: number, y: number) => void;
  onCursor?: (cursor: Cursor) => void;
  reset?: number;
  showCrosshair?: boolean;
}) {
  const { ref, width, height } = useSize();
  const [view, setView] = useState(domain);
  const [pan, setPan] = useState(false);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; view: Bounds } | null>(null);
  const clip = useId().replace(/:/g, "");
  const [rows, cols] = array.shape;
  const data = useMemo(() => values(array), [array]);
  const max = useMemo(() => peakValue(data), [data]);
  const raster = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = cols;
    canvas.height = rows;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(cols, rows);
    const out = image.data;
    const signed = display === "signed";
    const dbSpan = Math.max(1, -floor);
    const normMax = max || 1;
    for (let i = 0; i < data.length; i++) {
      const t = signed
        ? 0.5 + data[i] / (2 * normMax)
        : display === "db"
          ? (relativeDB(data[i], max, floor) - floor) / dbSpan
          : data[i] / normMax;
      writeColour(t, palette, signed, out, i * 4);
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }, [cols, rows, data, max, display, floor, palette]);
  const colours = useMemo(
    () =>
      Array.from({ length: 41 }, (_, i) => {
        const rgb = colour(i / 40, palette, display === "signed");
        return `rgb(${rgb.join(",")})`;
      }),
    [palette, display],
  );
  useEffect(() => {
    setView(domain);
    setHover(null);
  }, [domain.x0, domain.x1, domain.y0, domain.y1, reset]);
  const left = 58,
    top = 16,
    right = display === "db" ? 72 : 88,
    w = Math.max(70, width - left - right),
    h = Math.max(50, height - 65);
  const domainXSpan = Math.max(1e-9, domain.x1 - domain.x0);
  const domainYSpan = Math.max(1e-9, domain.y1 - domain.y0);
  const viewXSpan = Math.max(1e-9, view.x1 - view.x0);
  const viewYSpan = Math.max(1e-9, view.y1 - view.y0);
  const px = (x: number) => left + ((x - view.x0) / viewXSpan) * w;
  const py = (y: number) => top + ((y - view.y0) / viewYSpan) * h;
  const bounded = useCallback(
    (next: Bounds) => {
      const sx = Math.min(
        domainXSpan,
        Math.max(domainXSpan / 128, next.x1 - next.x0),
      );
      const sy = Math.min(
        domainYSpan,
        Math.max(domainYSpan / 128, next.y1 - next.y0),
      );
      const x0 = Math.max(domain.x0, Math.min(domain.x1 - sx, next.x0));
      const y0 = Math.max(domain.y0, Math.min(domain.y1 - sy, next.y0));
      return { x0, x1: x0 + sx, y0, y1: y0 + sy };
    },
    [domain.x0, domain.x1, domain.y0, domain.y1, domainXSpan, domainYSpan],
  );
  const zoom = useCallback(
    (factor: number, center?: [number, number]) =>
      setView((old) => {
        const x = center?.[0] ?? (old.x0 + old.x1) / 2,
          y = center?.[1] ?? (old.y0 + old.y1) / 2;
        return bounded({
          x0: x + (old.x0 - x) * factor,
          x1: x + (old.x1 - x) * factor,
          y0: y + (old.y0 - y) * factor,
          y1: y + (old.y1 - y) * factor,
        });
      }),
    [bounded],
  );
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect(),
        v = viewRef.current;
      const vx = Math.max(1e-9, v.x1 - v.x0);
      const vy = Math.max(1e-9, v.y1 - v.y0);
      const x = v.x0 + ((event.clientX - rect.left - left) / w) * vx,
        y = v.y0 + ((event.clientY - rect.top - top) / h) * vy;
      zoom(event.deltaY > 0 ? 1.2 : 1 / 1.2, [x, y]);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [w, h, zoom]);
  const locate = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = view.x0 + ((event.clientX - rect.left - left) / w) * viewXSpan,
      y = view.y0 + ((event.clientY - rect.top - top) / h) * viewYSpan;
    return [
      Math.max(view.x0, Math.min(view.x1, x)),
      Math.max(view.y0, Math.min(view.y1, y)),
    ] as [number, number];
  };
  const inspect = (x: number, y: number) => {
    const ix = Math.max(
      0,
      Math.min(
        cols - 1,
        Math.round(((x - domain.x0) / domainXSpan) * (cols - 1)),
      ),
    );
    const iy = Math.max(
      0,
      Math.min(
        rows - 1,
        Math.round(((y - domain.y0) / domainYSpan) * (rows - 1)),
      ),
    );
    onCursor?.({ x, y, value: data[iy * cols + ix] });
  };
  const cross = hover || selection || peak;
  const dx = domainXSpan / Math.max(1, cols - 1),
    dy = domainYSpan / Math.max(1, rows - 1);
  const xTicks = useMemo(
    () => ticks(view.x0, view.x1),
    [view.x0, view.x1],
  );
  const yTicks = useMemo(
    () => ticks(view.y0, view.y1),
    [view.y0, view.y1],
  );
  return (
    <section className="plot-panel">
      <header className="plot-heading">
        <span>{title}</span>
        <div className="plot-tools" role="group" aria-label={`${title} tools`}>
          <button
            title="Inspect coordinates"
            aria-label={`Inspect ${title}`}
            aria-pressed={!pan}
            onClick={() => setPan(false)}
          >
            <Crosshair size={14} />
          </button>
          <button
            title="Pan"
            aria-label={`Pan ${title}`}
            aria-pressed={pan}
            onClick={() => setPan(!pan)}
          >
            <Hand size={14} />
          </button>
          <button
            title="Zoom in (+)"
            aria-label={`Zoom in ${title}`}
            onClick={() => zoom(1 / 1.5)}
          >
            <Plus size={14} />
          </button>
          <button
            title="Zoom out (−)"
            aria-label={`Zoom out ${title}`}
            onClick={() => zoom(1.5)}
          >
            <Minus size={14} />
          </button>
          <button
            title="Fit axes (Home)"
            aria-label={`Fit ${title}`}
            onClick={() => setView(domain)}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </header>
      <div className="plot-body" ref={ref}>
        <svg
          ref={svg}
          width="100%"
          height="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          tabIndex={0}
          aria-label={`${title}; ${xLabel}; ${yLabel}. Arrow keys move the profile cursor. Home fits axes.`}
          className={pan ? "pan-cursor" : "inspect-cursor"}
          onPointerDown={(event) => {
            if (pan) {
              drag.current = { x: event.clientX, y: event.clientY, view };
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }}
          onPointerMove={(event) => {
            if (drag.current) {
              const d = drag.current,
                dvx = Math.max(1e-9, d.view.x1 - d.view.x0),
                dvy = Math.max(1e-9, d.view.y1 - d.view.y0),
                sx = ((event.clientX - d.x) / w) * dvx,
                sy = ((event.clientY - d.y) / h) * dvy;
              setView(
                bounded({
                  x0: d.view.x0 - sx,
                  x1: d.view.x1 - sx,
                  y0: d.view.y0 - sy,
                  y1: d.view.y1 - sy,
                }),
              );
            } else {
              const point = locate(event);
              setHover(point);
              inspect(...point);
            }
          }}
          onPointerUp={(event) => {
            if (drag.current) {
              drag.current = null;
              event.currentTarget.releasePointerCapture(event.pointerId);
            } else {
              const point = locate(event);
              onPick?.(...point);
            }
          }}
          onPointerLeave={() => {
            if (!drag.current) setHover(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Home") {
              event.preventDefault();
              setView(domain);
            } else if (event.key === "+" || event.key === "=") {
              event.preventDefault();
              zoom(1 / 1.5);
            } else if (event.key === "-") {
              event.preventDefault();
              zoom(1.5);
            } else if (event.key.startsWith("Arrow")) {
              event.preventDefault();
              const old = selection ||
                peak || [(view.x0 + view.x1) / 2, (view.y0 + view.y1) / 2];
              const x = Math.max(
                domain.x0,
                Math.min(
                  domain.x1,
                  old[0] +
                    (event.key === "ArrowRight"
                      ? dx
                      : event.key === "ArrowLeft"
                        ? -dx
                        : 0),
                ),
              );
              const y = Math.max(
                domain.y0,
                Math.min(
                  domain.y1,
                  old[1] +
                    (event.key === "ArrowDown"
                      ? dy
                      : event.key === "ArrowUp"
                        ? -dy
                        : 0),
                ),
              );
              onPick?.(x, y);
              inspect(x, y);
            }
          }}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={left} y={top} width={w} height={h} />
            </clipPath>
            <linearGradient id={`${clip}bar`} x1="0" x2="0" y1="1" y2="0">
              {colours.map((c, i) => (
                <stop key={i} offset={`${(i / 40) * 100}%`} stopColor={c} />
              ))}
            </linearGradient>
          </defs>
          <rect x={left} y={top} width={w} height={h} className="axis-paper" />
          <g clipPath={`url(#${clip})`}>
            <image
              href={raster}
              x={px(domain.x0 - dx / 2)}
              y={py(domain.y0 - dy / 2)}
              width={((domainXSpan + dx) / viewXSpan) * w}
              height={((domainYSpan + dy) / viewYSpan) * h}
              preserveAspectRatio="none"
              style={{ imageRendering: "pixelated" }}
            />
            {showCrosshair && cross ? (
              <g className="plot-crosshair">
                <line
                  x1={px(cross[0])}
                  x2={px(cross[0])}
                  y1={top}
                  y2={top + h}
                />
                <line
                  x1={left}
                  x2={left + w}
                  y1={py(cross[1])}
                  y2={py(cross[1])}
                />
              </g>
            ) : null}
            {truth.map(([x, y], i) => (
              <g key={i} className="truth-mark">
                {truthRadius ? (
                  <ellipse
                    cx={px(x)}
                    cy={py(y)}
                    rx={Math.abs(px(x + truthRadius) - px(x))}
                    ry={Math.abs(py(y + truthRadius) - py(y))}
                    fill="none"
                    strokeDasharray="4 3"
                  />
                ) : null}
                <circle cx={px(x)} cy={py(y)} r="5" />
                <path
                  d={`M${px(x) - 8},${py(y)}h16M${px(x)},${py(y) - 8}v16`}
                />
                <text x={px(x) + 8} y={py(y) + 16} className="truth-label">
                  S{i + 1}
                </text>
              </g>
            ))}
            {detections?.peaks.map((p) => {
              const x = p.x_m * 1000,
                y = p.z_m * 1000;
              const source = detections.truth.find(
                (t) => t.source_index === p.source_index,
              );
              return (
                <g
                  key={p.index}
                  data-testid="detected-peak"
                  data-peak-index={p.index}
                  data-source-index={p.source_index ?? "unmatched"}
                  className={`detected-peak ${p.source_index == null ? "unmatched" : "matched"}`}
                >
                  <title>{`P${p.index + 1}: x ${x.toFixed(3)} mm, z ${y.toFixed(3)} mm, ${p.relative_db.toFixed(2)} dB; ${p.source_index == null ? "unmatched" : `S${p.source_index + 1}, error ${(p.error_m! * 1000).toFixed(3)} mm`}`}</title>
                  {source && truth.length ? (
                    <line
                      x1={px(x)}
                      y1={py(y)}
                      x2={px(source.x_m * 1000)}
                      y2={py(source.z_m * 1000)}
                      strokeDasharray="3 2"
                    />
                  ) : null}
                  <path d={`M${px(x)},${py(y) - 6}l6,6l-6,6l-6,-6z`} />
                  <text x={px(x) + 8} y={py(y) - 8}>
                    P{p.index + 1}
                  </text>
                </g>
              );
            })}
            {peak && !detections ? (
              <g className="peak-mark">
                <path
                  d={`M${px(peak[0])},${py(peak[1]) - 6}l6,6l-6,6l-6,-6z`}
                />
              </g>
            ) : null}
          </g>
          {xTicks.map((v) => (
            <g key={v}>
              <line
                x1={px(v)}
                x2={px(v)}
                y1={top + h}
                y2={top + h + 4}
                className="axis-stroke"
              />
              <text x={px(v)} y={top + h + 18} textAnchor="middle">
                {tickLabel(v, viewXSpan)}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={v}>
              <line
                x1={left - 4}
                x2={left}
                y1={py(v)}
                y2={py(v)}
                className="axis-stroke"
              />
              <text x={left - 8} y={py(v) + 4} textAnchor="end">
                {tickLabel(v, viewYSpan)}
              </text>
            </g>
          ))}
          <rect x={left} y={top} width={w} height={h} className="axis-border" />
          <text
            x={left + w / 2}
            y={height - 9}
            textAnchor="middle"
            className="axis-title"
          >
            {xLabel}
          </text>
          <text
            transform={`translate(14 ${top + h / 2}) rotate(-90)`}
            textAnchor="middle"
            className="axis-title"
          >
            {yLabel}
          </text>
          <rect
            x={left + w + 17}
            y={top}
            width="10"
            height={h}
            fill={`url(#${clip}bar)`}
            className="color-border"
          />
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <text key={f} x={left + w + 32} y={top + f * h + 4}>
              {display === "db"
                ? `${Math.round(floor * f)}`
                : display === "signed"
                  ? ((1 - 2 * f) * max).toExponential(1)
                  : ((1 - f) * max).toExponential(1)}
            </text>
          ))}
          <text x={left + w + 18} y={height - 24} className="color-unit">
            {display === "db" ? "dB" : display === "signed" ? "a.u." : "linear"}
          </text>
        </svg>
      </div>
    </section>
  );
}

export function LinePlot({
  points,
  title,
  xLabel,
  yLabel,
  xWindow,
  normalize = false,
  symmetric = false,
  onCursor,
  cursor,
  onSelectX,
}: {
  points: [number, number][];
  title: string;
  xLabel: string;
  yLabel: string;
  xWindow?: [number, number];
  normalize?: boolean;
  symmetric?: boolean;
  onCursor?: (cursor: Cursor) => void;
  cursor?: [number, number];
  onSelectX?: (x: number) => void;
}) {
  const { ref, width, height } = useSize();
  const clip = useId().replace(/:/g, "");
  const visible = useMemo(
    () =>
      xWindow
        ? points.filter(([x]) => x >= xWindow[0] && x <= xWindow[1])
        : points,
    [points, xWindow?.[0], xWindow?.[1]],
  );
  const left = 57,
    top = 15,
    w = Math.max(70, width - 75),
    h = Math.max(35, height - 57);
  let xmin = xWindow?.[0] ?? visible[0]?.[0] ?? 0,
    xmax = xWindow?.[1] ?? visible.at(-1)?.[0] ?? 1;
  if (xmax <= xmin) xmax = xmin + 1;
  const xSpan = Math.max(1e-9, xmax - xmin);
  const bounds = useMemo(() => {
    let lo = 0,
      hi = 0;
    for (const [, y] of visible) {
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    return [lo, hi];
  }, [visible]);
  let [ymin, ymax] = bounds;
  const scale = normalize ? Math.max(Math.abs(ymin), Math.abs(ymax), 1e-30) : 1;
  ymin /= scale;
  ymax /= scale;
  if (symmetric) {
    ymax = Math.max(-ymin, ymax);
    ymin = -ymax;
  }
  if (ymax <= ymin) ymax = ymin + 1;
  const padding = (ymax - ymin) * 0.06;
  ymax += padding;
  if (ymin < 0) ymin -= padding;
  const ySpan = Math.max(1e-9, ymax - ymin);
  const px = (x: number) => left + ((x - xmin) / xSpan) * w,
    py = (y: number) => top + ((ymax - y) / ySpan) * h;
  const sampled = useMemo(() => {
    if (visible.length < width * 3) return visible;
    const output: [number, number][] = [];
    const step = Math.ceil(visible.length / (width * 2));
    for (let i = 0; i < visible.length; i += step) {
      let lo = i,
        hi = i;
      for (let j = i; j < Math.min(i + step, visible.length); j++) {
        if (visible[j][1] < visible[lo][1]) lo = j;
        if (visible[j][1] > visible[hi][1]) hi = j;
      }
      if (lo < hi) output.push(visible[lo], visible[hi]);
      else output.push(visible[hi], visible[lo]);
    }
    return output;
  }, [visible, width]);
  const line = useMemo(
    () =>
      sampled
        .map(
          ([x, y], i) =>
            `${i ? "L" : "M"}${px(x).toFixed(2)},${py(y / scale).toFixed(2)}`,
        )
        .join(" "),
    [sampled, xmin, xmax, ymin, ymax, scale, w, h],
  );
  const xTickCount = Math.max(2, Math.min(6, Math.floor(w / 58)));
  const xTicks = useMemo(
    () => ticks(xmin, xmax, xTickCount),
    [xmin, xmax, xTickCount],
  );
  const yTicks = useMemo(() => ticks(ymin, ymax, 3), [ymin, ymax]);
  return (
    <section className="plot-panel line-panel">
      <header className="plot-heading">
        <span>{title}</span>
        <small>{yLabel}</small>
      </header>
      <div className="plot-body" ref={ref}>
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title}; ${xLabel}; ${yLabel}`}
          tabIndex={onSelectX ? 0 : undefined}
          onClick={
            onSelectX
              ? (event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const position =
                    ((event.clientX - rect.left) * width) / rect.width;
                  onSelectX(
                    Math.max(
                      xmin,
                      Math.min(xmax, xmin + ((position - left) / w) * xSpan),
                    ),
                  );
                }
              : undefined
          }
          onKeyDown={
            onSelectX
              ? (event) => {
                  const x = cursor?.[0] ?? xmin,
                    delta = xSpan / 200;
                  if (
                    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  ) {
                    event.preventDefault();
                    onSelectX(
                      event.key === "Home"
                        ? xmin
                        : event.key === "End"
                          ? xmax
                          : Math.max(
                              xmin,
                              Math.min(
                                xmax,
                                x +
                                  (event.key === "ArrowLeft" ? -delta : delta),
                              ),
                            ),
                    );
                  }
                }
              : undefined
          }
          onPointerMove={(event) => {
            if (onCursor) {
              const rect = event.currentTarget.getBoundingClientRect();
              const x = xmin + ((event.clientX - rect.left - left) / w) * xSpan;
              const i = Math.max(
                0,
                Math.min(
                  visible.length - 1,
                  Math.round(((x - xmin) / xSpan) * (visible.length - 1)),
                ),
              );
              onCursor({ x, y: visible[i]?.[1] ?? 0 });
            }
          }}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={left} y={top} width={w} height={h} />
            </clipPath>
          </defs>
          <rect x={left} y={top} width={w} height={h} className="axis-paper" />
          {xTicks.map((v) => (
            <g key={v}>
              <line
                x1={px(v)}
                x2={px(v)}
                y1={top}
                y2={top + h}
                className="axis-grid"
              />
              <text x={px(v)} y={top + h + 18} textAnchor="middle">
                {tickLabel(v, xSpan)}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={left + w}
                y1={py(v)}
                y2={py(v)}
                className="axis-grid"
              />
              <text x={left - 7} y={py(v) + 4} textAnchor="end">
                {tickLabel(v, ySpan)}
              </text>
            </g>
          ))}
          <g clipPath={`url(#${clip})`}>
            <path d={line} className="trace-path" />
            {cursor && cursor[0] >= xmin && cursor[0] <= xmax ? (
              <g
                className="line-time-cursor"
                aria-label="Selected simulation time"
              >
                <line
                  x1={px(cursor[0])}
                  x2={px(cursor[0])}
                  y1={top}
                  y2={top + h}
                />
                <circle
                  cx={px(cursor[0])}
                  cy={py(cursor[1] / scale)}
                  r="3.2"
                />
              </g>
            ) : null}
          </g>
          <rect x={left} y={top} width={w} height={h} className="axis-border" />
          <text
            x={left + w / 2}
            y={height - 6}
            textAnchor="middle"
            className="axis-title"
          >
            {xLabel}
          </text>
        </svg>
      </div>
    </section>
  );
}

export { ScenePlot } from "./SceneCanvas";
