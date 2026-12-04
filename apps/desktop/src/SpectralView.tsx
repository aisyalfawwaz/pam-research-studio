import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { spectralBands, spectralDefaults } from "../../../packages/contracts";
import type {
  BinaryArray,
  Run,
  SpectralBand,
  SpectralBandSummary,
  SpectralReport,
  SpectralSettings,
} from "../../../packages/contracts";
import { RasterPlot } from "./plots";
import type { Cursor, Palette } from "./plots";
import { EmptyView, mapDomain, runLabel } from "./WorkspaceViews";
import { request } from "./useWorkbench";
import type { Workbench } from "./useWorkbench";

const BAND_LABELS: Record<SpectralBand, string> = {
  fullband: "Fullband",
  subharmonic: "Sub ½f₀",
  fundamental: "Fund f₀",
  harmonic: "Harm nf₀",
  ultraharmonic: "Ultra (n+½)f₀",
  broadband: "Broadband",
  custom: "Custom",
};

const BAND_FILLS: Record<SpectralBand, string> = {
  fullband: "rgba(100, 116, 139, 0.08)",
  subharmonic: "rgba(168, 85, 247, 0.16)",
  fundamental: "rgba(14, 165, 233, 0.18)",
  harmonic: "rgba(16, 185, 129, 0.16)",
  ultraharmonic: "rgba(245, 158, 11, 0.18)",
  broadband: "rgba(100, 116, 139, 0.13)",
  custom: "rgba(236, 72, 153, 0.16)",
};

const BAND_STROKES: Record<SpectralBand, string> = {
  fullband: "#64748b",
  subharmonic: "#a855f7",
  fundamental: "#0ea5e9",
  harmonic: "#10b981",
  ultraharmonic: "#f59e0b",
  broadband: "#64748b",
  custom: "#ec4899",
};

function fmtDb(value: number | null | undefined, digits = 2) {
  return value == null || !Number.isFinite(value)
    ? "—"
    : value.toFixed(digits);
}

function fmtIntervals(intervals: [number, number][]) {
  if (!intervals.length) return "—";
  return intervals
    .map(([lo, hi]) => `${(lo / 1e6).toFixed(2)}–${(hi / 1e6).toFixed(2)}`)
    .join(", ");
}

function niceTicks(low: number, high: number, count = 5) {
  const span = Math.max(1e-9, high - low);
  const raw = span / count;
  const scale = 10 ** Math.floor(Math.log10(raw || 1));
  const frac = raw / scale;
  const step =
    (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10) * scale;
  const out: number[] = [];
  for (let x = Math.ceil(low / step) * step; x <= high + step * 1e-7; x += step) {
    out.push(Math.abs(x) < step * 1e-7 ? 0 : x);
  }
  return out;
}

function SpectrumPlot({
  report,
  mapBand,
  onSelectBand,
}: {
  report: SpectralReport;
  mapBand: SpectralBand;
  onSelectBand: (band: SpectralBand) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 560, height: 320 });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const clip = useId().replace(/:/g, "");

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) => {
      setSize({
        width: Math.max(240, entry.contentRect.width),
        height: Math.max(180, entry.contentRect.height),
      });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const freqsMHz = useMemo(
    () => report.spectrum.frequency_hz.map((f) => f / 1e6),
    [report.spectrum.frequency_hz],
  );
  const psdDb = report.spectrum.psd_db;

  const left = 54;
  const right = 18;
  const top = 16;
  const bottom = 38;
  const w = Math.max(80, size.width - left - right);
  const h = Math.max(60, size.height - top - bottom);

  const nyquistMHz = report.nyquist_hz / 1e6;
  const fMin = freqsMHz[0] ?? 0;
  const fMax = Math.max(
    fMin + 0.1,
    nyquistMHz,
    freqsMHz[freqsMHz.length - 1] ?? nyquistMHz,
  );

  const [yMin, yMax] = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of psdDb) {
      if (Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [-100, 0];
    if (report.noise_floor_psd_db != null) {
      lo = Math.min(lo, report.noise_floor_psd_db - 4);
    }
    if (hi <= lo) hi = lo + 10;
    const pad = Math.max(3, (hi - lo) * 0.08);
    return [lo - pad, hi + pad];
  }, [psdDb, report.noise_floor_psd_db]);

  const px = (fMHz: number) =>
    left + ((fMHz - fMin) / Math.max(1e-9, fMax - fMin)) * w;
  const py = (db: number) =>
    top + ((yMax - db) / Math.max(1e-9, yMax - yMin)) * h;

  const pathD = useMemo(() => {
    if (!freqsMHz.length) return "";
    const step =
      freqsMHz.length > w * 2 ? Math.ceil(freqsMHz.length / (w * 2)) : 1;
    const pts: string[] = [];
    for (let i = 0; i < freqsMHz.length; i += step) {
      const cmd = pts.length === 0 ? "M" : "L";
      pts.push(
        `${cmd}${px(freqsMHz[i]).toFixed(1)},${py(psdDb[i] ?? yMin).toFixed(1)}`,
      );
    }
    if (step > 1 && freqsMHz.length > 1) {
      const last = freqsMHz.length - 1;
      pts.push(
        `L${px(freqsMHz[last]).toFixed(1)},${py(psdDb[last] ?? yMin).toFixed(1)}`,
      );
    }
    return pts.join(" ");
  }, [freqsMHz, psdDb, w, h, fMin, fMax, yMin, yMax]);

  const peakPoint = useMemo(() => {
    if (report.peak_frequency_hz == null || !freqsMHz.length) return null;
    const targetMHz = report.peak_frequency_hz / 1e6;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < freqsMHz.length; i++) {
      const d = Math.abs(freqsMHz[i] - targetMHz);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return {
      freqMHz: freqsMHz[best],
      psdDb: psdDb[best],
    };
  }, [report.peak_frequency_hz, freqsMHz, psdDb]);

  const xTicks = useMemo(
    () => niceTicks(fMin, fMax, Math.max(3, Math.min(7, Math.floor(w / 70)))),
    [fMin, fMax, w],
  );
  const yTicks = useMemo(() => niceTicks(yMin, yMax, 5), [yMin, yMax]);

  const hoverPoint =
    hoverIdx != null && hoverIdx >= 0 && hoverIdx < freqsMHz.length
      ? { freqMHz: freqsMHz[hoverIdx], psdDb: psdDb[hoverIdx] }
      : null;

  const bandRegions = useMemo(
    () => report.bands.filter((b) => b.band !== "fullband"),
    [report.bands],
  );

  return (
    <section className="plot-panel spectral-psd-panel">
      <header className="plot-heading">
        <span>Multi-channel RF power spectral density</span>
        <small>
          {hoverPoint
            ? `${hoverPoint.freqMHz.toFixed(3)} MHz · ${hoverPoint.psdDb.toFixed(1)} dB`
            : peakPoint
              ? `Peak ${peakPoint.freqMHz.toFixed(3)} MHz · ${peakPoint.psdDb.toFixed(1)} dB`
              : `Δf ${(report.frequency_resolution_hz / 1000).toFixed(1)} kHz`}
        </small>
      </header>
      <div className="plot-body" ref={boxRef}>
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="img"
          aria-label="Multi-channel RF power spectral density"
          className="inspect-cursor"
          onPointerMove={(e) => {
            if (!freqsMHz.length) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const svgX =
              ((e.clientX - rect.left) * size.width) / Math.max(1, rect.width);
            const freq =
              fMin + ((svgX - left) / Math.max(1, w)) * (fMax - fMin);
            if (svgX < left || svgX > left + w) {
              setHoverIdx(null);
              return;
            }
            let lo = 0;
            let hi = freqsMHz.length - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (freqsMHz[mid] < freq) lo = mid + 1;
              else hi = mid;
            }
            if (
              lo > 0 &&
              Math.abs(freqsMHz[lo - 1] - freq) < Math.abs(freqsMHz[lo] - freq)
            ) {
              lo -= 1;
            }
            setHoverIdx(lo);
          }}
          onPointerLeave={() => setHoverIdx(null)}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={left} y={top} width={w} height={h} />
            </clipPath>
          </defs>
          <rect x={left} y={top} width={w} height={h} className="axis-paper" />

          {xTicks.map((v) => (
            <g key={`x-${v}`}>
              <line
                x1={px(v)}
                x2={px(v)}
                y1={top}
                y2={top + h}
                className="axis-grid"
              />
              <text x={px(v)} y={top + h + 16} textAnchor="middle">
                {v.toFixed(v >= 10 ? 1 : 2).replace(/\.?0+$/, "") || "0"}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={`y-${v}`}>
              <line
                x1={left}
                x2={left + w}
                y1={py(v)}
                y2={py(v)}
                className="axis-grid"
              />
              <text x={left - 7} y={py(v) + 3.5} textAnchor="end">
                {v.toFixed(0)}
              </text>
            </g>
          ))}

          <g clipPath={`url(#${clip})`}>
            {bandRegions.map((b: SpectralBandSummary) =>
              b.intervals_hz.map(([loHz, hiHz], idx) => {
                const x1 = px(loHz / 1e6);
                const x2 = px(hiHz / 1e6);
                const rw = Math.max(2, x2 - x1);
                const selected = mapBand === b.band;
                return (
                  <rect
                    key={`${b.band}-${idx}`}
                    x={x1}
                    y={top}
                    width={rw}
                    height={h}
                    role="button"
                    tabIndex={0}
                    aria-label={`Select ${b.label} band (${(loHz / 1e6).toFixed(2)} to ${(hiHz / 1e6).toFixed(2)} MHz)`}
                    className={`spectral-band-rect ${selected ? "selected" : ""}`}
                    fill={BAND_FILLS[b.band]}
                    fillOpacity={selected ? 1 : 0.65}
                    stroke={selected ? BAND_STROKES[b.band] : "none"}
                    strokeWidth={selected ? 1.3 : 0}
                    onClick={() => onSelectBand(b.band)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectBand(b.band);
                      }
                    }}
                  >
                    <title>
                      {b.label}: {(loHz / 1e6).toFixed(3)}–
                      {(hiHz / 1e6).toFixed(3)} MHz ({b.share_pct.toFixed(1)}%)
                    </title>
                  </rect>
                );
              }),
            )}

            <g className="spectral-nyquist-line">
              <line
                x1={px(nyquistMHz)}
                x2={px(nyquistMHz)}
                y1={top}
                y2={top + h}
              />
              <text
                x={Math.min(left + w - 4, px(nyquistMHz) - 5)}
                y={top + 12}
                textAnchor="end"
              >
                Nyquist {nyquistMHz.toFixed(2)} MHz
              </text>
            </g>

            {pathD ? <path d={pathD} className="trace-path" /> : null}

            {report.noise_floor_psd_db != null ? (
              <g className="spectral-noise-line">
                <line
                  x1={left}
                  x2={left + w}
                  y1={py(report.noise_floor_psd_db)}
                  y2={py(report.noise_floor_psd_db)}
                />
                <text
                  x={left + w - 8}
                  y={Math.max(top + 11, py(report.noise_floor_psd_db) - 8)}
                  textAnchor="end"
                >
                  Noise floor {report.noise_floor_psd_db.toFixed(1)} dB
                </text>
              </g>
            ) : null}

            {peakPoint ? (
              <g className="spectral-peak-dot">
                <circle
                  cx={px(peakPoint.freqMHz)}
                  cy={py(peakPoint.psdDb)}
                  r={4}
                />
              </g>
            ) : null}

            {hoverPoint ? (
              <g className="spectral-crosshair">
                <line
                  x1={px(hoverPoint.freqMHz)}
                  x2={px(hoverPoint.freqMHz)}
                  y1={top}
                  y2={top + h}
                />
                <line
                  x1={left}
                  x2={left + w}
                  y1={py(hoverPoint.psdDb)}
                  y2={py(hoverPoint.psdDb)}
                />
                <circle
                  cx={px(hoverPoint.freqMHz)}
                  cy={py(hoverPoint.psdDb)}
                  r={3.5}
                />
              </g>
            ) : null}
          </g>

          <rect x={left} y={top} width={w} height={h} className="axis-border" />
          <text
            x={left + w / 2}
            y={size.height - 6}
            textAnchor="middle"
            className="axis-title"
          >
            Frequency (MHz)
          </text>
          <text
            transform={`translate(14 ${top + h / 2}) rotate(-90)`}
            textAnchor="middle"
            className="axis-title"
          >
            PSD (dB)
          </text>
        </svg>
      </div>
    </section>
  );
}

export function SpectralView({
  w,
  onCursor,
}: {
  w: Workbench;
  onCursor?: (cursor: Cursor | null) => void;
}) {
  const eligible = useMemo(
    () => w.runs.filter((r) => r.status === "simulated" || r.status === "complete"),
    [w.runs],
  );
  const [selectedId, setSelectedId] = useState<string>(() =>
    w.run && ["simulated", "complete"].includes(w.run.status)
      ? w.run.id
      : eligible[0]?.id || "",
  );
  useEffect(() => {
    if (w.run && ["simulated", "complete"].includes(w.run.status)) {
      setSelectedId(w.run.id);
    }
  }, [w.run?.id, w.run?.status]);

  const runId = eligible.some((r) => r.id === selectedId)
    ? selectedId
    : eligible[0]?.id || "";

  const [fetchedRun, setFetchedRun] = useState<Run | null>(null);
  const activeRun =
    runId && w.run?.id === runId
      ? w.run
      : runId && fetchedRun?.id === runId
        ? fetchedRun
        : null;

  const [signal, setSignal] = useState<"raw" | "processed">(
    spectralDefaults.signal,
  );
  const [fundamentalMHz, setFundamentalMHz] = useState(1.0);
  const [bandwidthMHz, setBandwidthMHz] = useState(
    spectralDefaults.bandwidth_hz / 1e6,
  );
  const [windowKind, setWindowKind] = useState<
    "hann" | "blackmanharris" | "hamming"
  >(spectralDefaults.window);
  const [mapBand, setMapBand] = useState<SpectralBand>(
    spectralDefaults.map_band,
  );
  const [mapMethod, setMapMethod] = useState<"das" | "tea">(
    spectralDefaults.map_method,
  );
  const [mapDisplay, setMapDisplay] = useState<"db" | "linear">("db");
  const [palette, setPalette] = useState<Palette>("viridis");
  const [showTruth, setShowTruth] = useState(true);
  const [customLowMHz, setCustomLowMHz] = useState(0.5);
  const [customHighMHz, setCustomHighMHz] = useState(2.5);

  const [report, setReport] = useState<SpectralReport | null>(null);
  const [mapArray, setMapArray] = useState<BinaryArray | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!runId) {
      setFetchedRun(null);
      return;
    }
    if (w.run?.id === runId) return;
    let active = true;
    request<Run>("run", runId)
      .then((rec) => {
        if (active) setFetchedRun(rec);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [runId, w.run?.id]);

  const initializedRunRef = useRef<string>("");
  useEffect(() => {
    if (!activeRun || initializedRunRef.current === activeRun.id) return;
    initializedRunRef.current = activeRun.id;
    setFundamentalMHz(Number((activeRun.config.frequency_hz / 1e6).toFixed(4)));
    if (!activeRun.config.processing || activeRun.status !== "complete") {
      setSignal("raw");
    }
  }, [activeRun]);

  const hasProcessed =
    !!activeRun?.config.processing && activeRun.status === "complete";
  const effectiveSignal: "raw" | "processed" = hasProcessed ? signal : "raw";

  const settings = useMemo<SpectralSettings>(() => {
    const safeFund = Math.max(
      0.1,
      Math.min(10, Number.isFinite(fundamentalMHz) ? fundamentalMHz : 1),
    );
    const safeBw = Math.max(
      0.01,
      Math.min(2, Number.isFinite(bandwidthMHz) ? bandwidthMHz : 0.15),
    );
    const safeLo = Math.max(
      0.05,
      Math.min(49.9, Number.isFinite(customLowMHz) ? customLowMHz : 0.5),
    );
    const safeHi = Math.max(
      safeLo + 0.05,
      Math.min(50, Number.isFinite(customHighMHz) ? customHighMHz : 2.5),
    );
    return {
      signal: effectiveSignal,
      fundamental_hz: safeFund * 1e6,
      bandwidth_hz: safeBw * 1e6,
      max_harmonic: spectralDefaults.max_harmonic,
      broadband_low_hz: null,
      broadband_high_hz: null,
      window: windowKind,
      map_band: mapBand,
      map_method: mapMethod,
      custom_low_hz: mapBand === "custom" ? safeLo * 1e6 : null,
      custom_high_hz: mapBand === "custom" ? safeHi * 1e6 : null,
    };
  }, [
    effectiveSignal,
    fundamentalMHz,
    bandwidthMHz,
    windowKind,
    mapBand,
    mapMethod,
    customLowMHz,
    customHighMHz,
  ]);

  useEffect(() => {
    if (!runId || !activeRun) {
      setReport(null);
      setMapArray(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      Promise.all([
        request<SpectralReport>("spectral", { run_id: runId, settings }),
        window.pam.spectralMap(runId, settings),
      ])
        .then(([rep, arr]) => {
          if (!active) return;
          setReport(rep);
          setMapArray(arr);
        })
        .catch((e) => {
          if (!active) return;
          setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 160);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, activeRun?.id, settings]);

  const handleExport = async (format: "csv" | "json") => {
    if (!runId) return;
    setExporting(true);
    setError("");
    try {
      const res = await window.pam.exportSpectral(runId, settings, format);
      if (res) {
        w.log(`Exported spectral ${format.toUpperCase()}: ${res.path}`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      w.log(msg, "error");
    } finally {
      setExporting(false);
    }
  };

  if (!eligible.length) {
    return (
      <EmptyView
        title="No RF run available for spectral analysis"
        text="Simulate the scene or select a simulated/reconstructed run in the Project panel or Run history."
        action={
          w.project && !w.locked && w.config
            ? { label: "Simulate RF", run: () => void w.simulate() }
            : undefined
        }
      />
    );
  }

  const bandLabel = BAND_LABELS[mapBand];

  return (
    <div className="spectral-workspace">
      <div className="editor-strip">
        <strong>Spectral PAM</strong>
        <label>
          Run{" "}
          <select
            aria-label="Spectral run"
            value={runId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {eligible.map((r) => (
              <option key={r.id} value={r.id}>
                {runLabel(r.id, w.runs)} ·{" "}
                {r.status === "simulated" ? "RF ready" : "Complete"} ·{" "}
                {new Date(r.created).toLocaleTimeString("en-GB")}
              </option>
            ))}
          </select>
        </label>
        <label>
          Signal{" "}
          <select
            aria-label="Spectral RF signal"
            value={effectiveSignal}
            onChange={(e) =>
              setSignal(e.target.value as "raw" | "processed")
            }
          >
            <option value="raw">Raw RF</option>
            <option value="processed" disabled={!hasProcessed}>
              Conditioned · SciPy
            </option>
          </select>
        </label>
        <label>
          f₀ (MHz){" "}
          <input
            aria-label="Fundamental frequency (MHz)"
            type="number"
            step={0.1}
            min={0.1}
            max={10}
            value={fundamentalMHz}
            onChange={(e) =>
              setFundamentalMHz(
                Math.max(0.1, Math.min(10, e.target.valueAsNumber || 0.1)),
              )
            }
          />
        </label>
        <label>
          Δf (MHz){" "}
          <input
            aria-label="Band half-width (MHz)"
            type="number"
            step={0.01}
            min={0.01}
            max={2}
            value={bandwidthMHz}
            onChange={(e) =>
              setBandwidthMHz(
                Math.max(0.01, Math.min(2, e.target.valueAsNumber || 0.01)),
              )
            }
          />
        </label>
        <label>
          Window{" "}
          <select
            aria-label="FFT window"
            value={windowKind}
            onChange={(e) =>
              setWindowKind(
                e.target.value as "hann" | "blackmanharris" | "hamming",
              )
            }
          >
            <option value="hann">Hann</option>
            <option value="blackmanharris">Blackman–Harris</option>
            <option value="hamming">Hamming</option>
          </select>
        </label>
        <label>
          Method{" "}
          <select
            aria-label="Spectral reconstruction method"
            value={mapMethod}
            onChange={(e) => setMapMethod(e.target.value as "das" | "tea")}
          >
            <option value="tea">TEA exposure</option>
            <option value="das">Passive DAS</option>
          </select>
        </label>
        <label>
          Display{" "}
          <select
            aria-label="Spectral map display"
            value={mapDisplay}
            onChange={(e) => setMapDisplay(e.target.value as "db" | "linear")}
          >
            <option value="db">Relative dB</option>
            <option value="linear">Linear</option>
          </select>
        </label>
        <label>
          Colour{" "}
          <select
            aria-label="Spectral map colour"
            value={palette}
            onChange={(e) => setPalette(e.target.value as Palette)}
          >
            <option value="viridis">Viridis</option>
            <option value="thermal">Thermal</option>
            <option value="gray">Grayscale</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={showTruth}
            onChange={(e) => setShowTruth(e.target.checked)}
          />
          Truth
        </label>
        <div className="strip-space" />
        <button
          disabled={loading || exporting || w.locked}
          onClick={() => void handleExport("csv")}
        >
          <Download size={12} />
          Export CSV
        </button>
        <button
          disabled={loading || exporting || w.locked}
          onClick={() => void handleExport("json")}
        >
          <Download size={12} />
          Export JSON
        </button>
      </div>

      <div
        className="spectral-band-bar"
        role="group"
        aria-label="Cavitation spectral bands"
      >
        <span className="spectral-band-caption">Band map</span>
        {spectralBands.map((band) => (
          <button
            key={band}
            type="button"
            className="spectral-band-btn"
            data-band={band}
            aria-pressed={mapBand === band}
            onClick={() => setMapBand(band)}
          >
            <span className="spectral-band-dot" />
            {BAND_LABELS[band]}
          </button>
        ))}
        {mapBand === "custom" ? (
          <div className="spectral-custom-inputs">
            <label>
              Low (MHz)
              <input
                aria-label="Custom band low (MHz)"
                type="number"
                step={0.05}
                min={0.05}
                max={49.9}
                value={customLowMHz}
                onChange={(e) => {
                  const val = Math.max(
                    0.05,
                    Math.min(49.9, e.target.valueAsNumber || 0.05),
                  );
                  setCustomLowMHz(val);
                  if (val >= customHighMHz) {
                    setCustomHighMHz(Math.min(50, Number((val + 0.1).toFixed(2))));
                  }
                }}
              />
            </label>
            <label>
              High (MHz)
              <input
                aria-label="Custom band high (MHz)"
                type="number"
                step={0.05}
                min={0.1}
                max={50}
                value={customHighMHz}
                onChange={(e) => {
                  const val = Math.max(
                    customLowMHz + 0.05,
                    Math.min(50, e.target.valueAsNumber || customLowMHz + 0.05),
                  );
                  setCustomHighMHz(val);
                }}
              />
            </label>
          </div>
        ) : null}
        <div className="strip-space" />
        <span className="spectral-status-meta" role="status">
          {loading
            ? "Computing spectral analysis…"
            : report
              ? `${report.active_channels} ch · fₛ ${(report.sampling_hz / 1e6).toFixed(1)} MHz · Nyquist ${(report.nyquist_hz / 1e6).toFixed(2)} MHz`
              : "Ready"}
        </span>
      </div>

      {error ? (
        <div className="error-strip" role="alert">
          <span className="severity-error">Spectral error</span>
          <span>{error}</span>
        </div>
      ) : null}

      <div className="spectral-scroll">
        {report && activeRun ? (
          <>
            <div className="spectral-grid">
              <SpectrumPlot
                report={report}
                mapBand={mapBand}
                onSelectBand={setMapBand}
              />
              <div className="spectral-map-panel">
                {mapArray ? (
                  <RasterPlot
                    array={mapArray}
                    domain={mapDomain(activeRun.config)}
                    xLabel="Lateral x (mm)"
                    yLabel="Depth z (mm)"
                    truth={
                      showTruth
                        ? activeRun.config.sources.map((s) => [
                            s.x_m * 1000,
                            s.z_m * 1000,
                          ])
                        : []
                    }
                    peak={
                      report.map_summary.peak_x_m != null &&
                      report.map_summary.peak_z_m != null
                        ? [
                            report.map_summary.peak_x_m * 1000,
                            report.map_summary.peak_z_m * 1000,
                          ]
                        : undefined
                    }
                    display={mapDisplay}
                    palette={palette}
                    title={`${BAND_LABELS[report.map_summary.band]} · ${report.map_summary.method.toUpperCase()}`}
                    onCursor={onCursor}
                  />
                ) : (
                  <div className="monitor-wait">
                    Loading band-selective PAM map…
                  </div>
                )}
                <div className="spectral-map-meta">
                  <span>
                    Peak{" "}
                    {report.map_summary.peak_x_m != null &&
                    report.map_summary.peak_z_m != null
                      ? `(${(report.map_summary.peak_x_m * 1000).toFixed(2)}, ${(report.map_summary.peak_z_m * 1000).toFixed(2)}) mm`
                      : "—"}
                  </span>
                  <span>
                    Err{" "}
                    {report.map_summary.localization_error_m != null
                      ? `${(report.map_summary.localization_error_m * 1000).toFixed(3)} mm`
                      : "—"}
                  </span>
                  <span>
                    {report.map_summary.runtime_ms.toFixed(1)} ms ·{" "}
                    {report.map_summary.receive_model}
                  </span>
                </div>
              </div>
            </div>

            <div
              className="benchmark-scores spectral-kpis"
              aria-label="Spectral cavitation indices"
            >
              <div>
                <span>Peak frequency</span>
                <strong>
                  {report.peak_frequency_hz != null
                    ? (report.peak_frequency_hz / 1e6).toFixed(3)
                    : "—"}
                </strong>
                <small>
                  MHz · f₀ {(report.fundamental_hz / 1e6).toFixed(2)} MHz
                </small>
              </div>
              <div>
                <span>Harmonic / f₀</span>
                <strong>
                  {fmtDb(report.indices.harmonic_to_fundamental_db)}
                </strong>
                <small>dB · integer multiples nf₀</small>
              </div>
              <div>
                <span>Ultraharmonic / f₀</span>
                <strong>
                  {fmtDb(report.indices.ultraharmonic_to_fundamental_db)}
                </strong>
                <small>dB · half-integer (n+½)f₀</small>
              </div>
              <div>
                <span>Subharmonic / f₀</span>
                <strong>
                  {fmtDb(report.indices.subharmonic_to_fundamental_db)}
                </strong>
                <small>dB · ½f₀ band energy</small>
              </div>
              <div>
                <span>Fund. / Broadband</span>
                <strong>
                  {fmtDb(report.indices.fundamental_to_broadband_db)}
                </strong>
                <small>
                  dB · Broadband{" "}
                  {report.indices.broadband_to_total_pct.toFixed(1)}%
                </small>
              </div>
            </div>

            <div className="benchmark-table-scroll">
              <table aria-label="Spectral band energy breakdown">
                <thead>
                  <tr>
                    <th>Band</th>
                    <th>Intervals (MHz)</th>
                    <th>Bins</th>
                    <th>Rel. power (dB)</th>
                    <th>Share (%)</th>
                    <th>Nyquist</th>
                    <th>Map</th>
                  </tr>
                </thead>
                <tbody>
                  {report.bands.map((b) => (
                    <tr
                      key={b.band}
                      className={mapBand === b.band ? "selected-row" : ""}
                    >
                      <td>{b.label}</td>
                      <td>{fmtIntervals(b.intervals_hz)}</td>
                      <td>{b.bin_count}</td>
                      <td>{fmtDb(b.relative_db)}</td>
                      <td>{b.share_pct.toFixed(2)}</td>
                      <td>
                        <span
                          className={`status-chip ${b.nyquist_valid ? "status-ok" : "status-warn"}`}
                        >
                          {b.nyquist_valid
                            ? "Resolved"
                            : b.aliased_orders.length
                              ? `Aliased (${b.aliased_orders.join(",")})`
                              : "Out of band"}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setMapBand(b.band)}
                        >
                          {mapBand === b.band ? "Active" : "Show map"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {report.warnings.length > 0 ? (
              <div className="spectral-warning" role="note">
                <strong>Spectral diagnostics</strong>
                <ul>
                  {report.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="spectral-note" role="note">
              {report.descriptive_note}
            </div>
          </>
        ) : (
          <div className="monitor-wait">
            {loading
              ? "Calculating multi-channel spectrum and band-selective PAM map…"
              : "Select a simulated or complete run to inspect spectral bands."}
          </div>
        )}
      </div>
    </div>
  );
}
