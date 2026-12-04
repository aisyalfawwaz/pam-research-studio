import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  FolderOpen,
  Play,
  ShieldCheck,
} from "lucide-react";
import { pambenchMethods, pambenchSplits } from "../../../packages/contracts";
import type {
  PAMBenchInspectResult,
  PAMBenchMethod,
  PAMBenchReport,
  PAMBenchSplit,
} from "../../../packages/contracts";
import { EmptyView } from "./WorkspaceViews";
import type { Workbench } from "./useWorkbench";

const METHOD_COLORS: Record<PAMBenchMethod, string> = {
  das: "#0072bd",
  tea: "#0d9488",
  cf: "#d97706",
  rcb: "#7c3aed",
  atp: "#db2777",
};

const METHOD_LABELS: Record<PAMBenchMethod, string> = {
  das: "Passive DAS",
  tea: "TEA",
  cf: "CF-DAS",
  rcb: "RCB",
  atp: "ATP (Track B)",
};

const SPLIT_LABELS: Record<PAMBenchSplit, string> = {
  dev_val: "dev_val",
  local_test: "local_test",
  transfer_alt: "transfer_alt",
  dev_train: "dev_train",
  external_lab_test: "external_lab_test",
};

const fmtNum = (v: number | null | undefined, digits = 3) =>
  v == null || !Number.isFinite(v) ? "—" : v.toFixed(digits);

const fmtPct = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`;

function ErrorCdfPlot({
  report,
  toleranceMm,
}: {
  report: PAMBenchReport;
  toleranceMm: number;
}) {
  const width = 520;
  const height = 260;
  const left = 52;
  const right = 18;
  const top = 16;
  const bottom = 38;
  const w = width - left - right;
  const h = height - top - bottom;

  const methodsWithCurves = useMemo(
    () =>
      pambenchMethods.filter(
        (m) => (report.error_curves[m]?.length ?? 0) > 0,
      ),
    [report.error_curves],
  );

  const maxErrMm = useMemo(() => {
    let hi = Math.max(toleranceMm * 1.5, 2.5);
    for (const m of methodsWithCurves) {
      for (const pt of report.error_curves[m] || []) {
        if (Number.isFinite(pt.error_mm)) hi = Math.max(hi, pt.error_mm);
      }
    }
    return Math.min(20, Math.max(1.5, Math.ceil(hi * 1.08 * 2) / 2));
  }, [methodsWithCurves, report.error_curves, toleranceMm]);

  const px = (err: number) =>
    left + (Math.max(0, Math.min(maxErrMm, err)) / maxErrMm) * w;
  const py = (cdf: number) => top + (1 - Math.max(0, Math.min(1, cdf))) * h;

  const xTicks = useMemo(() => {
    const step = maxErrMm <= 3 ? 0.5 : maxErrMm <= 6 ? 1 : 2;
    const out: number[] = [];
    for (let v = 0; v <= maxErrMm + 1e-6; v += step) out.push(Number(v.toFixed(2)));
    return out;
  }, [maxErrMm]);

  return (
    <section className="plot-panel pambench-plot-card">
      <header className="plot-heading">
        <span>Localization error CDF (empirical)</span>
        <small>Tolerance {toleranceMm.toFixed(1)} mm</small>
      </header>
      <div className="pambench-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="PAMBench localization error CDF"
          className="pambench-svg"
        >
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
                {v}
              </text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={`y-${v}`}>
              <line
                x1={left}
                x2={left + w}
                y1={py(v)}
                y2={py(v)}
                className="axis-grid"
              />
              <text x={left - 7} y={py(v) + 3.5} textAnchor="end">
                {(v * 100).toFixed(0)}%
              </text>
            </g>
          ))}
          {toleranceMm <= maxErrMm ? (
            <g className="spectral-nyquist-line">
              <line
                x1={px(toleranceMm)}
                x2={px(toleranceMm)}
                y1={top}
                y2={top + h}
              />
              <text
                x={Math.min(left + w - 4, px(toleranceMm) + 5)}
                y={top + 13}
              >
                r_tol {toleranceMm.toFixed(1)} mm
              </text>
            </g>
          ) : null}
          {methodsWithCurves.map((m) => {
            const pts = report.error_curves[m] || [];
            if (!pts.length) return null;
            const d = [
              `M${px(0).toFixed(1)},${py(0).toFixed(1)}`,
              ...pts.map(
                (p) => `L${px(p.error_mm).toFixed(1)},${py(p.cdf).toFixed(1)}`,
              ),
              `L${px(maxErrMm).toFixed(1)},${py(1).toFixed(1)}`,
            ].join(" ");
            return (
              <path
                key={m}
                d={d}
                fill="none"
                stroke={METHOD_COLORS[m]}
                strokeWidth="2.1"
              />
            );
          })}
          <rect x={left} y={top} width={w} height={h} className="axis-border" />
          <text
            x={left + w / 2}
            y={height - 6}
            textAnchor="middle"
            className="axis-title"
          >
            Matched Euclidean error (mm)
          </text>
          <text
            transform={`translate(14 ${top + h / 2}) rotate(-90)`}
            textAnchor="middle"
            className="axis-title"
          >
            Fraction ≤ err
          </text>
        </svg>
        <div className="pambench-legend">
          {methodsWithCurves.map((m) => (
            <span key={m} className="pambench-legend-item">
              <i style={{ background: METHOD_COLORS[m] }} />
              {METHOD_LABELS[m]}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

function StratumDiagnosticPlot({ report }: { report: PAMBenchReport }) {
  const strata = useMemo(() => {
    const names = Array.from(
      new Set(report.stratum_breakdown.map((r) => r.stratum)),
    );
    return names.map((stratum) => {
      const rows = report.stratum_breakdown.filter((r) => r.stratum === stratum);
      const bestErr = rows
        .map((r) => r.eucl_err_median_mm)
        .filter((v): v is number => v != null && Number.isFinite(v));
      const worstErr = bestErr.length ? Math.max(...bestErr) : 0;
      const recalls = rows
        .map((r) => r.recall)
        .filter((v): v is number => v != null && Number.isFinite(v));
      const minRecall = recalls.length ? Math.min(...recalls) : 1;
      const degraded = rows.some((r) => r.degraded);
      return { stratum, worstErr, minRecall, degraded };
    });
  }, [report.stratum_breakdown]);

  const width = 520;
  const height = Math.max(220, 48 + strata.length * 24);
  const left = 148;
  const right = 98;
  const top = 16;
  const w = width - left - right;
  const maxBarErr = Math.max(2, ...strata.map((s) => s.worstErr));

  return (
    <section className="plot-panel pambench-plot-card">
      <header className="plot-heading">
        <span>Error & recall breakdown by stratum</span>
        <small>Worst-method median error per stratum</small>
      </header>
      <div className="pambench-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="PAMBench error and recall by stratum"
          className="pambench-svg"
        >
          {strata.map((s, idx) => {
            const y = top + idx * 24;
            const bw = Math.max(
              3,
              (Math.min(maxBarErr, s.worstErr) / maxBarErr) * w,
            );
            return (
              <g key={s.stratum}>
                <text x={left - 8} y={y + 13} textAnchor="end">
                  {s.stratum.replace("challenge_", "chall: ")}
                </text>
                <rect
                  x={left}
                  y={y + 2}
                  width={bw}
                  height={14}
                  rx={3}
                  fill={s.degraded ? "var(--warning)" : "var(--accent)"}
                  fillOpacity={0.82}
                />
                <text x={left + bw + 6} y={y + 13}>
                  {s.worstErr.toFixed(2)} mm · {(s.minRecall * 100).toFixed(0)}%
                </text>
              </g>
            );
          })}
          {!strata.length ? (
            <text x={width / 2} y={height / 2} textAnchor="middle">
              No positive-truth strata evaluated
            </text>
          ) : null}
        </svg>
      </div>
    </section>
  );
}

export function PAMBenchView({ w }: { w: Workbench }) {
  const [inspection, setInspection] = useState<PAMBenchInspectResult | null>(
    null,
  );
  const [suiteDir, setSuiteDir] = useState("");
  const [splits, setSplits] = useState<PAMBenchSplit[]>([
    "dev_val",
    "local_test",
    "transfer_alt",
  ]);
  const [methods, setMethods] = useState<PAMBenchMethod[]>(["das", "tea", "cf"]);
  const [maxCases, setMaxCases] = useState(24);
  const [bandpass, setBandpass] = useState(true);
  const [toleranceMm, setToleranceMm] = useState(2.0);
  const [busy, setBusy] = useState(false);
  const [importingId, setImportingId] = useState("");
  const [error, setError] = useState("");
  const [report, setReport] = useState<PAMBenchReport | null>(null);

  const selectedSuite = inspection?.selected ?? null;

  const inspectPath = async (path: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await window.pam.inspectPAMBench(path);
      setInspection(res);
      setSuiteDir(res.selected.suite_dir);
      setReport(null);
      const presentSplits = Object.keys(res.selected.split_counts).filter(
        (s): s is PAMBenchSplit => pambenchSplits.includes(s as PAMBenchSplit),
      );
      if (presentSplits.length) {
        const defaults = presentSplits.filter((s) => s !== "dev_train");
        setSplits(defaults.length ? defaults : [presentSplits[0]]);
      }
      w.log(
        `PAMBench (Beta): loaded suite '${res.selected.suite_name}' (${res.selected.n_acquisitions} acquisitions).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const browseFolder = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await window.pam.browsePAMBench();
      if (!res) return;
      setInspection(res);
      setSuiteDir(res.selected.suite_dir);
      setReport(null);
      const presentSplits = Object.keys(res.selected.split_counts).filter(
        (s): s is PAMBenchSplit => pambenchSplits.includes(s as PAMBenchSplit),
      );
      if (presentSplits.length) {
        const defaults = presentSplits.filter((s) => s !== "dev_train");
        setSplits(defaults.length ? defaults : [presentSplits[0]]);
      }
      w.log(
        `PAMBench (Beta): loaded suite '${res.selected.suite_name}' (${res.selected.n_acquisitions} acquisitions).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const buildRequest = () => ({
    suite_dir: suiteDir,
    splits: splits.length ? splits : (["dev_val"] as PAMBenchSplit[]),
    methods: methods.length ? methods : (["das"] as PAMBenchMethod[]),
    max_cases: maxCases,
    apply_usable_bandpass: bandpass,
    verify_checksums: true,
    threshold_db: -12,
    min_separation_m: 0.001,
    match_tolerance_m: toleranceMm / 1000,
    rcb_subarray: 16,
    rcb_radius: 0.1,
    rcb_loading: 0.001,
  });

  const runValidation = async () => {
    if (!suiteDir) return;
    setBusy(true);
    setError("");
    try {
      const out = await window.pam.runPAMBench(buildRequest());
      setReport(out);
      w.log(
        `PAMBench (Beta) complete: ${out.n_cases_evaluated} cases evaluated in ${(out.total_runtime_ms / 1000).toFixed(2)} s.`,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      w.log(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format: "csv" | "json") => {
    if (!suiteDir || !report) return;
    setBusy(true);
    setError("");
    try {
      const saved = await window.pam.exportPAMBench(buildRequest(), format);
      if (saved) w.log(`Exported PAMBench Beta report: ${saved.path}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleImportCase = async (conditionId: string) => {
    if (!suiteDir || !w.project) return;
    setImportingId(conditionId);
    setError("");
    try {
      const run = await window.pam.importPAMBenchCase({
        suite_dir: suiteDir,
        condition_id: conditionId,
        verify_checksum: true,
        apply_bandpass_preset: bandpass,
      });
      await w.refreshRuns();
      w.activateRun(run, "rf");
      w.log(
        `Imported PAMBench case '${conditionId}' as ${run.config.samples}×${run.config.channels} RF run (Beta).`,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      w.log(msg, "error");
    } finally {
      setImportingId("");
    }
  };

  const toggleSplit = (sp: PAMBenchSplit) =>
    setSplits((prev) =>
      prev.includes(sp)
        ? prev.length > 1
          ? prev.filter((x) => x !== sp)
          : prev
        : [...prev, sp],
    );

  const toggleMethod = (m: PAMBenchMethod) =>
    setMethods((prev) =>
      prev.includes(m)
        ? prev.length > 1
          ? prev.filter((x) => x !== m)
          : prev
        : [...prev, m],
    );

  const bestErr = useMemo(() => {
    if (!report) return null;
    const errs = report.method_summary
      .map((r) => r.eucl_err_median_mm)
      .filter((v): v is number => v != null);
    return errs.length ? Math.min(...errs) : null;
  }, [report]);

  const bestRecall = useMemo(() => {
    if (!report) return null;
    const recs = report.method_summary
      .map((r) => r.recall)
      .filter((v): v is number => v != null);
    return recs.length ? Math.max(...recs) : null;
  }, [report]);

  const maxNullFar = useMemo(() => {
    if (!report) return null;
    const fars = report.method_summary
      .map((r) => r.null_far)
      .filter((v): v is number => v != null);
    return fars.length ? Math.max(...fars) : null;
  }, [report]);

  return (
    <div className="pambench-workspace">
      <div className="editor-strip">
        <div className="pambench-title-wrap">
          <ShieldCheck size={15} />
          <strong>PAMBench Validation</strong>
          <span className="beta-tag" title="Experimental cross-solver validation bridge">
            BETA
          </span>
        </div>
        <button
          disabled={busy || w.locked}
          onClick={() => void browseFolder()}
        >
          <FolderOpen size={13} />
          Open dataset folder…
        </button>
        {inspection && inspection.suites.length > 1 ? (
          <label>
            Suite{" "}
            <select
              aria-label="PAMBench suite"
              value={suiteDir}
              disabled={busy}
              onChange={(e) => void inspectPath(e.target.value)}
            >
              {inspection.suites.map((s) => (
                <option key={s.suite_dir} value={s.suite_dir}>
                  {s.suite_name} · {s.n_acquisitions} cases ({s.tier})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="strip-space" />
        <button
          disabled={busy || !report}
          onClick={() => void handleExport("csv")}
        >
          <Download size={12} />
          Export CSV
        </button>
        <button
          disabled={busy || !report}
          onClick={() => void handleExport("json")}
        >
          <Download size={12} />
          Export JSON
        </button>
      </div>

      <div className="pambench-beta-banner" role="note">
        <AlertTriangle size={14} />
        <div>
          <strong>Beta Cross-Solver &amp; Dataset Bridge</strong> — Supports
          PAMBench v0.1 HDF5+JSON suites (<code>ci_smoke</code>,{" "}
          <code>pilot_v0.1</code>, <code>pilot_v0.2</code>, and compliant
          experimental lab captures). Track A blind isolation &amp; SHA-256
          verification are enforced; in-silico suite agreement does not
          establish experimental or clinical validity.
        </div>
      </div>

      {error ? (
        <div className="error-strip" role="alert">
          <span className="severity-error">PAMBench error</span>
          <span>{error}</span>
        </div>
      ) : null}

      {!selectedSuite ? (
        <EmptyView
          title="Open a PAMBench v0.1 dataset or suite folder (Beta)"
          text="Select either a PAMBench dataset root (containing data/ci_smoke, pilot_v0.1, pilot_v0.2) or a single suite directory containing manifest_public.json to run blind cross-solver benchmarks, inspect failure modes, or import RF cases into your Studio project."
          action={{
            label: "Open dataset folder…",
            run: () => void browseFolder(),
          }}
        />
      ) : (
        <div className="pambench-scroll">
          <div className="pambench-controls">
            <div className="pambench-suite-meta">
              <strong>{selectedSuite.suite_name}</strong>
              <span>Tier: {selectedSuite.lab_manifest.tier || "unknown"}</span>
              <span>{selectedSuite.n_acquisitions} acquisitions</span>
              <span>
                Track B metadata: {selectedSuite.track_b_count}
              </span>
              {selectedSuite.has_reference_csv ? (
                <span className="status-chip status-ok">
                  Reference pilot_summary.csv linked
                </span>
              ) : null}
            </div>

            <div className="pambench-control-row">
              <div
                className="pambench-check-group"
                role="group"
                aria-label="Validation splits"
              >
                <span className="pambench-group-label">Splits</span>
                {(
                  Object.keys(selectedSuite.split_counts) as PAMBenchSplit[]
                ).map((sp) => (
                  <label key={sp}>
                    <input
                      type="checkbox"
                      checked={splits.includes(sp)}
                      disabled={busy}
                      onChange={() => toggleSplit(sp)}
                    />
                    {SPLIT_LABELS[sp] || sp} ({selectedSuite.split_counts[sp]})
                  </label>
                ))}
              </div>

              <div
                className="pambench-check-group"
                role="group"
                aria-label="Validation methods"
              >
                <span className="pambench-group-label">Methods</span>
                {pambenchMethods.map((m) => (
                  <label key={m}>
                    <input
                      type="checkbox"
                      checked={methods.includes(m)}
                      disabled={busy}
                      onChange={() => toggleMethod(m)}
                    />
                    {METHOD_LABELS[m]}
                  </label>
                ))}
              </div>

              <label>
                Max cases
                <input
                  aria-label="PAMBench max cases"
                  type="number"
                  min={1}
                  max={300}
                  value={maxCases}
                  disabled={busy}
                  onChange={(e) =>
                    setMaxCases(
                      Math.max(1, Math.min(300, e.target.valueAsNumber || 1)),
                    )
                  }
                />
              </label>
              <label>
                Tolerance (mm)
                <input
                  aria-label="PAMBench match tolerance (mm)"
                  type="number"
                  min={0.2}
                  max={20}
                  step={0.2}
                  value={toleranceMm}
                  disabled={busy}
                  onChange={(e) =>
                    setToleranceMm(
                      Math.max(0.2, Math.min(20, e.target.valueAsNumber || 2)),
                    )
                  }
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={bandpass}
                  disabled={busy}
                  onChange={(e) => setBandpass(e.target.checked)}
                />
                Usable bandpass
              </label>
              <button
                type="button"
                className="run-command"
                disabled={busy || w.locked}
                onClick={() => void runValidation()}
              >
                <Play size={13} />
                {busy ? "Running…" : "Run validation"}
              </button>
            </div>
          </div>

          {report ? (
            <>
              <div className="pambench-kpis">
                <div className="benchmark-score-card">
                  <span>Best median error</span>
                  <strong>{fmtNum(bestErr, 3)}</strong>
                  <small>mm Euclidean (matched)</small>
                </div>
                <div className="benchmark-score-card">
                  <span>Best recall</span>
                  <strong>{fmtPct(bestRecall)}</strong>
                  <small>Within {toleranceMm.toFixed(1)} mm tolerance</small>
                </div>
                <div className="benchmark-score-card">
                  <span>Max null-noise FAR</span>
                  <strong>{fmtPct(maxNullFar)}</strong>
                  <small>Calibrated on dev_val nulls</small>
                </div>
                <div className="benchmark-score-card">
                  <span>Integrity &amp; runtime</span>
                  <strong>
                    {report.verified_checksums}/{report.n_cases_evaluated}
                  </strong>
                  <small>
                    SHA-256 verified · {(report.total_runtime_ms / 1000).toFixed(2)} s
                  </small>
                </div>
              </div>

              <div className="pambench-charts">
                <ErrorCdfPlot report={report} toleranceMm={toleranceMm} />
                <StratumDiagnosticPlot report={report} />
              </div>

              {report.failure_modes.length > 0 ? (
                <section className="pambench-section">
                  <h3>Detected failure modes &amp; physical regimes</h3>
                  <div className="pambench-failures">
                    {report.failure_modes.map((fm, i) => (
                      <div key={i} className="pambench-failure-card">
                        <strong>
                          {METHOD_LABELS[fm.method]} · {fm.stratum}
                        </strong>
                        <p>{fm.explanation}</p>
                        <small>
                          Recall {fmtPct(fm.recall)} · Median error{" "}
                          {fmtNum(fm.eucl_err_median_mm, 2)} mm
                        </small>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="pambench-section">
                <h3>Studio method summary ({report.suite_name})</h3>
                <div className="benchmark-table-scroll">
                  <table
                    className="research-table"
                    aria-label="PAMBench method summary"
                  >
                    <thead>
                      <tr>
                        <th>Method</th>
                        <th>Cases</th>
                        <th>Median err (mm)</th>
                        <th>P90 err (mm)</th>
                        <th>Lat / Ax err (mm)</th>
                        <th>FWHM lat / ax (mm)</th>
                        <th>Recall</th>
                        <th>Precision</th>
                        <th>Weak recall</th>
                        <th>Null FAR</th>
                        <th>Runtime (ms)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.method_summary.map((row) => (
                        <tr key={row.method}>
                          <th>{METHOD_LABELS[row.method]}</th>
                          <td>{row.evaluated_cases}</td>
                          <td>{fmtNum(row.eucl_err_median_mm, 3)}</td>
                          <td>{fmtNum(row.eucl_err_p90_mm, 3)}</td>
                          <td>
                            {fmtNum(row.lat_err_median_mm, 2)} /{" "}
                            {fmtNum(row.ax_err_median_mm, 2)}
                          </td>
                          <td>
                            {fmtNum(row.fwhm_lat_mm, 2)} /{" "}
                            {fmtNum(row.fwhm_ax_mm, 2)}
                          </td>
                          <td>{fmtPct(row.recall)}</td>
                          <td>{fmtPct(row.precision)}</td>
                          <td>{fmtPct(row.weak_source_recall)}</td>
                          <td>{fmtPct(row.null_far)}</td>
                          <td>{fmtNum(row.runtime_median_ms, 1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {report.reference_comparison.length > 0 ? (
                <section className="pambench-section">
                  <h3>
                    Head-to-head vs PAMBench reference (pilot_summary.csv)
                  </h3>
                  <div className="benchmark-table-scroll">
                    <table
                      className="research-table"
                      aria-label="Head-to-head reference comparison"
                    >
                      <thead>
                        <tr>
                          <th>Split</th>
                          <th>Method</th>
                          <th>Studio err (mm)</th>
                          <th>Ref err (mm)</th>
                          <th>Δ err (mm)</th>
                          <th>Studio recall</th>
                          <th>Ref recall</th>
                          <th>Studio FAR</th>
                          <th>Ref FAR</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.reference_comparison.map((r, idx) => (
                          <tr key={idx}>
                            <td>{r.split}</td>
                            <th>{r.ref_method}</th>
                            <td>{fmtNum(r.studio_eucl_err_mm, 3)}</td>
                            <td>{fmtNum(r.ref_eucl_err_mm, 3)}</td>
                            <td>
                              {r.delta_err_mm == null
                                ? "—"
                                : `${r.delta_err_mm >= 0 ? "+" : ""}${r.delta_err_mm.toFixed(3)}`}
                            </td>
                            <td>{fmtPct(r.studio_recall)}</td>
                            <td>{fmtPct(r.ref_recall)}</td>
                            <td>{fmtPct(r.studio_null_far)}</td>
                            <td>{fmtPct(r.ref_null_far)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              <section className="pambench-section">
                <h3>
                  Evaluated acquisitions ({report.cases.length}) — 1-click import
                  into Studio
                </h3>
                <div className="benchmark-table-scroll">
                  <table
                    className="research-table"
                    aria-label="PAMBench evaluated cases"
                  >
                    <thead>
                      <tr>
                        <th>Condition ID</th>
                        <th>Split</th>
                        <th>Stratum</th>
                        <th>Sources</th>
                        <th>SNR (dB)</th>
                        <th>c_nom / c_true</th>
                        <th>Active ch</th>
                        <th>Results</th>
                        <th>Studio import</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.cases.map((c) => (
                        <tr key={c.condition_id}>
                          <th>{c.condition_id}</th>
                          <td>{c.split}</td>
                          <td>{c.stratum}</td>
                          <td>{c.n_sources}</td>
                          <td>{fmtNum(c.snr_db, 1)}</td>
                          <td>
                            {fmtNum(c.c_nom_m_s, 0)} / {fmtNum(c.c_true_m_s, 0)}
                          </td>
                          <td>
                            {c.active_channels}/{c.total_channels}
                          </td>
                          <td>
                            {Object.entries(c.methods)
                              .map(([m, st]) =>
                                st?.status === "evaluated"
                                  ? `${m.toUpperCase()}: ${fmtNum(st.error_mm, 2)}mm`
                                  : `${m.toUpperCase()}: ${st?.status}`,
                              )
                              .join(" · ")}
                          </td>
                          <td>
                            <button
                              type="button"
                              disabled={
                                !w.project ||
                                busy ||
                                importingId === c.condition_id
                              }
                              title={
                                w.project
                                  ? "Import raw RF HDF5 into the open Studio project (RF & Spectral ready)"
                                  : "Create or open a Studio project first"
                              }
                              onClick={() =>
                                void handleImportCase(c.condition_id)
                              }
                            >
                              {importingId === c.condition_id
                                ? "Importing…"
                                : "Import RF"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <div className="pambench-ready-hint">
              Select splits and methods above, then click{" "}
              <strong>Run validation</strong> to evaluate blind reconstructions,
              plot error CDFs, detect failure modes, and unlock 1-click RF case
              import.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
