"""Beta cross-solver validation bridge for PAMBench v0.1 HDF5+JSON suites."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
from pathlib import Path
from time import perf_counter
from typing import Any, Literal

import h5py
import numpy as np
from pydantic import Field
from scipy.signal import butter, hilbert, sosfiltfilt

from .models import Config, ReceiveArray, StrictModel
from .peaks import PeakSettings, detect_peaks, match_truth
from .reconstruction import fwhm, smoothed_covariance
from .robust import robust_steering

IDENTITY = {
    "id": "pam.validation.pambench",
    "version": "0.1.0-beta",
    "status": "beta",
    "schema_supported": "0.1.0",
}

BETA_NOTICE = (
    "BETA BRIDGE — External PAMBench v0.1 Dataset Validation. Blind Track A/B isolation is enforced "
    "(ground truth is never passed to reconstructors). Scores reflect the selected suite's physical "
    "generators or lab measurements; synthetic in-silico agreement does NOT establish experimental "
    "or clinical validity."
)

SplitName = Literal["dev_train", "dev_val", "local_test", "transfer_alt", "external_lab_test"]
MethodName = Literal["das", "tea", "cf", "rcb", "atp"]


class PAMBenchInspectRequest(StrictModel):
    path: str = Field(min_length=1, max_length=4096)


class PAMBenchRunRequest(StrictModel):
    suite_dir: str = Field(min_length=1, max_length=4096)
    splits: list[SplitName] = Field(
        default_factory=lambda: ["dev_val", "local_test", "transfer_alt"],
        min_length=1,
        max_length=5,
    )
    methods: list[MethodName] = Field(
        default_factory=lambda: ["das", "tea", "cf"],
        min_length=1,
        max_length=5,
    )
    max_cases: int = Field(default=24, ge=1, le=300)
    apply_usable_bandpass: bool = True
    verify_checksums: bool = True
    threshold_db: float = Field(default=-12.0, ge=-60.0, le=-1.0)
    min_separation_m: float = Field(default=0.001, ge=0.0002, le=0.02)
    match_tolerance_m: float = Field(default=0.002, ge=0.0002, le=0.02)
    rcb_subarray: int = Field(default=16, ge=2, le=64)
    rcb_radius: float = Field(default=0.1, ge=0.0, lt=1.0)
    rcb_loading: float = Field(default=0.001, ge=1e-8, le=0.1)


class PAMBenchImportRequest(StrictModel):
    suite_dir: str = Field(min_length=1, max_length=4096)
    condition_id: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_\-]+$")
    verify_checksum: bool = True
    apply_bandpass_preset: bool = True


class PAMBenchExportRequest(StrictModel):
    path: str = Field(min_length=1, max_length=4096)
    format: Literal["csv", "json"]
    request: PAMBenchRunRequest


def _finite_float(val: Any) -> float | None:
    if val is None:
        return None
    f = float(val)
    return f if math.isfinite(f) else None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _find_reference_csv(suite_dir: Path, suite_name: str) -> Path | None:
    candidates = [
        suite_dir / "pilot_summary.csv",
        suite_dir / "results" / suite_name / "pilot_summary.csv",
        suite_dir.parent / "results" / suite_name / "pilot_summary.csv",
        suite_dir.parent.parent / "results" / suite_name / "pilot_summary.csv",
    ]
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def _inspect_single_suite(suite_dir: Path) -> dict[str, Any]:
    manifest_path = suite_dir / "manifest_public.json"
    if not manifest_path.is_file():
        raise ValueError(f"No manifest_public.json found in {suite_dir}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("schema_version") != "0.1.0":
        raise ValueError("Unsupported PAMBench manifest schema_version (expected 0.1.0)")
    if manifest.get("coordinate_convention") != "right_handed_xyz_metres_z_depth":
        raise ValueError("Unsupported PAMBench coordinate convention")
    acqs = manifest.get("acquisitions") or []
    if not acqs:
        raise ValueError("PAMBench manifest contains zero acquisitions")

    split_counts: dict[str, int] = {}
    track_b_count = 0
    for entry in acqs:
        sp = str(entry.get("split", "unknown"))
        split_counts[sp] = split_counts.get(sp, 0) + 1
        if "B" in (entry.get("track_eligibility") or []):
            track_b_count += 1

    suite_name = str(manifest.get("suite_name") or suite_dir.name)
    ref_csv = _find_reference_csv(suite_dir, suite_name)
    gt_dir = suite_dir / "gt_hidden"
    return {
        "suite_name": suite_name,
        "suite_dir": str(suite_dir.resolve()),
        "schema_version": manifest["schema_version"],
        "created_utc": manifest.get("created_utc", ""),
        "license": manifest.get("license", ""),
        "fixture_notes": manifest.get("fixture_notes", ""),
        "lab_manifest": manifest.get("lab_manifest", {}),
        "label_provenance_by_endpoint": manifest.get("label_provenance_by_endpoint", {}),
        "n_acquisitions": len(acqs),
        "split_counts": split_counts,
        "track_b_count": track_b_count,
        "has_hidden_gt": gt_dir.is_dir(),
        "has_reference_csv": ref_csv is not None,
        "reference_csv_path": str(ref_csv.resolve()) if ref_csv else None,
        "acquisitions": [
            {
                "condition_id": e["condition_id"],
                "split": e["split"],
                "lab_id": e["lab_id"],
                "n_channels": int(e["n_channels"]),
                "n_samples": int(e["n_samples"]),
                "sampling_rate_hz": float(e["sampling_rate_hz"]),
                "nominal_sound_speed_m_s": float(e["nominal_sound_speed_m_s"]),
                "track_eligibility": list(e["track_eligibility"]),
            }
            for e in acqs[:300]
        ],
    }


def inspect_pambench_path(path_str: str) -> dict[str, Any]:
    """Inspect either a single PAMBench suite dir or a dataset root containing `data/`."""
    root = Path(path_str).expanduser().resolve()
    if not root.is_dir():
        raise ValueError("Choose an existing PAMBench dataset or suite directory")

    suite_dirs: list[Path] = []
    if (root / "manifest_public.json").is_file():
        suite_dirs = [root]
    else:
        search_roots = [root / "data", root] if (root / "data").is_dir() else [root]
        seen: set[Path] = set()
        for base in search_roots:
            for child in sorted(base.iterdir()):
                if child.is_dir() and (child / "manifest_public.json").is_file():
                    resolved = child.resolve()
                    if resolved not in seen:
                        seen.add(resolved)
                        suite_dirs.append(resolved)

    if not suite_dirs:
        raise ValueError(
            "No PAMBench v0.1 suite found (expected manifest_public.json directly or under data/<suite>/)"
        )

    suites = [_inspect_single_suite(sd) for sd in suite_dirs]
    preferred = next((s for s in suites if s["suite_name"] == "ci_smoke"), suites[0])
    return {
        "identity": IDENTITY,
        "beta_notice": BETA_NOTICE,
        "root_path": str(root),
        "suites": [
            {
                "suite_name": s["suite_name"],
                "suite_dir": s["suite_dir"],
                "n_acquisitions": s["n_acquisitions"],
                "split_counts": s["split_counts"],
                "tier": s["lab_manifest"].get("tier", "unknown"),
                "has_hidden_gt": s["has_hidden_gt"],
                "has_reference_csv": s["has_reference_csv"],
            }
            for s in suites
        ],
        "selected": preferred,
    }


def _safe_rf_path(suite_dir: Path, rf_relpath: str) -> Path:
    suite_resolved = suite_dir.resolve()
    candidate = (suite_resolved / rf_relpath).resolve()
    if not candidate.is_relative_to(suite_resolved):
        raise ValueError(f"Unsafe rf_relpath escapes suite directory: {rf_relpath}")
    if not candidate.is_file():
        raise ValueError(f"Missing HDF5 RF file: {candidate.name}")
    return candidate


def _load_acquisition(suite_dir: Path, entry: dict[str, Any], verify_checksum: bool) -> dict[str, Any]:
    rf_path = _safe_rf_path(suite_dir, str(entry["rf_relpath"]))
    checksum_ok = True
    if verify_checksum:
        digest = _sha256_file(rf_path)
        expected = str(entry.get("rf_sha256", ""))
        checksum_ok = digest == expected
        if not checksum_ok:
            raise ValueError(f"SHA-256 mismatch for {entry['condition_id']}")

    with h5py.File(rf_path, "r") as h5:
        rf = np.asarray(h5["rf"][:], dtype=np.float64)
        elem_pos = np.asarray(h5["element_positions_m"][:], dtype=np.float64)
        channel_mask = np.asarray(h5["channel_mask"][:], dtype=bool)
        grid_x = np.asarray(h5["grid_x_m"][:], dtype=np.float64)
        grid_z = np.asarray(h5["grid_z_m"][:], dtype=np.float64)
        valid_mask = np.asarray(h5["valid_spatial_mask"][:], dtype=bool)
        fs = float(h5.attrs["sampling_rate_hz"])
        t0 = float(h5.attrs["capture_start_s"])
        c_nom = float(h5.attrs["nominal_sound_speed_m_s"])
        band = tuple(float(v) for v in h5.attrs["usable_band_hz"])
        gain = float(h5.attrs.get("gain_v_per_count", 1.0))

        track_b = None
        if "track_b" in h5:
            grp = h5["track_b"]
            track_b = {
                "tx_trigger_time_s": float(grp.attrs["tx_trigger_time_s"]),
                "tx_origin_m": np.asarray(grp.attrs["tx_origin_m"], dtype=np.float64),
                "tx_pulse_duration_s": float(grp.attrs["tx_pulse_duration_s"]),
                "tx_sync_uncertainty_s": float(grp.attrs["tx_sync_uncertainty_s"]),
                "tx_regime": str(grp.attrs["tx_regime"]),
            }

    if rf.ndim != 2 or not np.isfinite(rf).all():
        raise ValueError(f"Non-finite or invalid RF matrix in {entry['condition_id']}")
    return {
        "condition_id": str(entry["condition_id"]),
        "split": str(entry["split"]),
        "track_eligibility": list(entry.get("track_eligibility") or []),
        "rf": rf * gain,  # shape (n_channels, n_samples)
        "elem_pos": elem_pos,
        "channel_mask": channel_mask,
        "grid_x": grid_x,
        "grid_z": grid_z,
        "valid_mask": valid_mask,
        "fs": fs,
        "t0": t0,
        "c_nom": c_nom,
        "usable_band": band,
        "track_b": track_b,
        "checksum_ok": checksum_ok,
    }


def _apply_bandpass(rf_active: np.ndarray, fs: float, band_hz: tuple[float, float]) -> np.ndarray:
    nyq = 0.5 * fs
    f_lo = max(1e3, min(float(band_hz[0]), 0.94 * nyq))
    f_hi = max(f_lo + 1e3, min(float(band_hz[1]), 0.98 * nyq))
    sos = butter(4, [f_lo, f_hi], btype="bandpass", fs=fs, output="sos")
    return sosfiltfilt(sos, rf_active, axis=-1)


def _linear_interp_delayed(
    rf_pad: np.ndarray,  # (M, N + pad)
    rel_samp: np.ndarray,  # (B, M) >= 0
    n_samples: int,
) -> np.ndarray:
    """Exact fractional-sample linear interpolation across pixels and active channels."""
    m_ch = rf_pad.shape[0]
    b_pix = rel_samp.shape[0]
    t_offsets = np.arange(n_samples, dtype=np.float64)[None, :]  # (1, N)
    n0 = np.floor(rel_samp).astype(np.int64)
    frac = (rel_samp - n0)[:, :, None]  # (B, M, 1)
    max_n0 = rf_pad.shape[1] - n_samples - 2
    n0 = np.clip(n0, 0, max(0, max_n0))

    sum_sig = np.zeros((b_pix, n_samples), dtype=np.float64)
    sum_sq = np.zeros((b_pix, n_samples), dtype=np.float64)
    for m in range(m_ch):
        idx = n0[:, m : m + 1] + t_offsets.astype(np.int64)
        v0 = rf_pad[m, idx]
        v1 = rf_pad[m, idx + 1]
        y = v0 + frac[:, m, :] * (v1 - v0)
        sum_sig += y
        sum_sq += y * y
    return sum_sig, sum_sq


def _reconstruct_native_grid(
    acq: dict[str, Any],
    req: PAMBenchRunRequest,
) -> tuple[dict[str, np.ndarray | None], dict[str, float]]:
    """Blind PAM reconstruction on the native PAMBench (nz, nx) grid."""
    active = acq["channel_mask"]
    m_valid = int(np.sum(active))
    if m_valid == 0:
        raise ValueError(f"Zero active channels in {acq['condition_id']}")

    rf_act = np.array(acq["rf"][active], dtype=np.float64, copy=True)
    if req.apply_usable_bandpass:
        rf_act = _apply_bandpass(rf_act, acq["fs"], acq["usable_band"])

    elem_act = acq["elem_pos"][active]
    grid_x = acq["grid_x"]
    grid_z = acq["grid_z"]
    nz, nx = len(grid_z), len(grid_x)
    n_pix = nz * nx
    n_samp = rf_act.shape[1]
    fs = acq["fs"]
    dt = 1.0 / fs

    xx, zz = np.meshgrid(grid_x, grid_z)
    px = xx.ravel()[:, None]
    pz = zz.ravel()[:, None]
    dists = np.sqrt(
        (px - elem_act[None, :, 0]) ** 2
        + (-elem_act[None, :, 1]) ** 2
        + (pz - elem_act[None, :, 2]) ** 2
    )
    delays = dists / acq["c_nom"]
    min_rx_delay = np.min(delays, axis=1)
    rel_delays = delays - min_rx_delay[:, None]
    rel_samp = rel_delays * fs

    methods = set(req.methods)
    maps: dict[str, np.ndarray | None] = {m: None for m in req.methods}
    runtimes: dict[str, float] = {}

    # Track A time-domain methods (DAS, TEA, CF)
    td_methods = methods & {"das", "tea", "cf"}
    atp_eligible = (
        "atp" in methods and "B" in acq["track_eligibility"] and acq["track_b"] is not None
    )

    if td_methods or atp_eligible:
        t_start = perf_counter()
        max_shift = int(np.ceil(np.max(rel_samp))) + 3
        rf_pad = np.zeros((m_valid, n_samp + max_shift + 2), dtype=np.float64)
        rf_pad[:, :n_samp] = rf_act

        das_out = np.zeros(n_pix, dtype=np.float64) if "das" in td_methods else None
        tea_out = np.zeros(n_pix, dtype=np.float64) if "tea" in td_methods else None
        cf_out = np.zeros(n_pix, dtype=np.float64) if "cf" in td_methods else None
        atp_out = np.zeros(n_pix, dtype=np.float64) if atp_eligible else None

        if atp_eligible:
            tb = acq["track_b"]
            t_axis = acq["t0"] + np.arange(n_samp, dtype=np.float64) * dt
            r_tx = tb["tx_origin_m"]
            tx_dist = np.sqrt(
                (xx.ravel() - r_tx[0]) ** 2 + (0.0 - r_tx[1]) ** 2 + (zz.ravel() - r_tx[2]) ** 2
            )
            tx_delay = tx_dist / acq["c_nom"]
            margin = 2.0 * tb["tx_sync_uncertainty_s"]
            t_gate_lo = tb["tx_trigger_time_s"] + tx_delay + min_rx_delay - margin
            t_gate_hi = (
                tb["tx_trigger_time_s"] + tx_delay + min_rx_delay + tb["tx_pulse_duration_s"] + margin
            )

        chunk = 192
        inv_m = 1.0 / float(m_valid)
        for s in range(0, n_pix, chunk):
            e = min(s + chunk, n_pix)
            sum_sig, sum_sq = _linear_interp_delayed(rf_pad, rel_samp[s:e], n_samp)
            beam = sum_sig * inv_m
            power = beam * beam
            if das_out is not None:
                das_out[s:e] = np.max(power, axis=1)
            if tea_out is not None:
                tea_out[s:e] = np.sum(power, axis=1) * dt
            if cf_out is not None:
                cf = np.clip(
                    np.divide(
                        sum_sig * sum_sig,
                        float(m_valid) * sum_sq,
                        out=np.zeros_like(sum_sig),
                        where=sum_sq > 1e-30,
                    ),
                    0.0,
                    1.0,
                )
                cf_out[s:e] = np.sum(cf * power, axis=1) * dt
            if atp_out is not None:
                gate = (t_axis[None, :] >= t_gate_lo[s:e, None]) & (
                    t_axis[None, :] <= t_gate_hi[s:e, None]
                )
                atp_out[s:e] = np.sum(power * gate, axis=1) * dt

        td_ms = (perf_counter() - t_start) * 1000.0
        v_mask = acq["valid_mask"]
        if das_out is not None:
            maps["das"] = np.where(v_mask, das_out.reshape(nz, nx), 0.0)
            runtimes["das"] = td_ms
        if tea_out is not None:
            maps["tea"] = np.where(v_mask, tea_out.reshape(nz, nx), 0.0)
            runtimes["tea"] = td_ms
        if cf_out is not None:
            maps["cf"] = np.where(v_mask, cf_out.reshape(nz, nx), 0.0)
            runtimes["cf"] = td_ms
        if atp_out is not None:
            maps["atp"] = np.where(v_mask, atp_out.reshape(nz, nx), 0.0)
            runtimes["atp"] = td_ms

    # Track A Robust Capon Beamforming (using Studio's exact spherical-uncertainty RCB)
    if "rcb" in methods:
        t_rcb = perf_counter()
        subarray = min(req.rcb_subarray, m_valid)
        analytic = hilbert(rf_act, axis=-1)  # (M, N)
        max_shift = int(np.ceil(np.max(rel_samp))) + 3
        ana_pad = np.zeros((m_valid, n_samp + max_shift + 2), dtype=np.complex128)
        ana_pad[:, :n_samp] = analytic
        t_offsets = np.arange(n_samp, dtype=np.int64)[None, :]
        n0_all = np.clip(np.floor(rel_samp).astype(np.int64), 0, max(0, ana_pad.shape[1] - n_samp - 2))
        frac_all = rel_samp - np.floor(rel_samp)

        # Evaluate across gated active temporal window (reduces noise floor & matches duration T)
        duration = max(dt, (n_samp - 1) * dt)
        weights_t = np.full(n_samp, np.sqrt(dt), dtype=np.float64)
        rcb_out = np.zeros(n_pix, dtype=np.float64)
        chunk = max(16, min(64, (16 * 1024**2) // max(1, m_valid * n_samp * 16)))
        for s in range(0, n_pix, chunk):
            e = min(s + chunk, n_pix)
            b = e - s
            aligned = np.empty((b, m_valid, n_samp), dtype=np.complex128)
            for m in range(m_valid):
                idx = n0_all[s:e, m : m + 1] + t_offsets
                y = ana_pad[m, idx] + frac_all[s:e, m : m + 1] * (ana_pad[m, idx + 1] - ana_pad[m, idx])
                aligned[:, m, :] = y * weights_t[None, :]
            cov = smoothed_covariance(aligned, subarray, duration)
            cov = 0.5 * (cov + cov.swapaxes(1, 2).conj())
            _, w, _ = robust_steering(cov, req.rcb_radius, req.rcb_loading)
            exposure = np.einsum("bi,bij,bj->b", w.conj(), cov, w).real * duration * 0.5
            rcb_out[s:e] = np.maximum(exposure, 0.0)
        maps["rcb"] = np.where(acq["valid_mask"], rcb_out.reshape(nz, nx), 0.0)
        runtimes["rcb"] = (perf_counter() - t_rcb) * 1000.0

    return maps, runtimes


def _select_entries(acqs: list[dict[str, Any]], splits: list[str], max_cases: int) -> list[dict[str, Any]]:
    chosen = [a for a in acqs if a.get("split") in splits]
    if len(chosen) <= max_cases:
        return chosen
    # Balanced round-robin across requested splits so no split is starved
    buckets = {sp: [a for a in chosen if a.get("split") == sp] for sp in splits}
    selected: list[dict[str, Any]] = []
    idx = 0
    while len(selected) < max_cases:
        progressed = False
        for sp in splits:
            b = buckets[sp]
            if idx < len(b):
                selected.append(b[idx])
                progressed = True
                if len(selected) >= max_cases:
                    break
        if not progressed:
            break
        idx += 1
    return selected


def _parse_reference_csv(csv_path: Path | None) -> list[dict[str, Any]]:
    if csv_path is None or not csv_path.is_file():
        return []
    method_map = {
        "tea_das (A)": "tea",
        "tea_cf (A)": "cf",
        "rcb (A)": "rcb",
        "atp_pam (B)": "atp",
    }
    rows: list[dict[str, Any]] = []
    with csv_path.open("r", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            studio_method = method_map.get(row.get("method", ""))
            if not studio_method:
                continue
            rows.append(
                {
                    "split": row["split"],
                    "ref_method": row["method"],
                    "studio_method": studio_method,
                    "ref_eucl_err_median_mm": _finite_float(row.get("eucl_err_median_mm") or None),
                    "ref_recall": _finite_float(row.get("recall_at_tau") or None),
                    "ref_null_far": _finite_float(row.get("null_far_at_tau") or None),
                    "ref_fwhm_lat_mm": _finite_float(row.get("fwhm_lat_mm") or None),
                    "ref_fwhm_ax_mm": _finite_float(row.get("fwhm_ax_mm") or None),
                }
            )
    return rows


def _diagnose_failure(stratum: str, method: str, recall: float | None, err_mm: float | None) -> str:
    if stratum == "transfer_alt" or "transfer" in stratum:
        return (
            f"{method.upper()} on transfer_alt shows sound-speed / domain shift degradation "
            f"(median err {err_mm:.2f} mm): homogeneous nominal c differs from medium c."
            if err_mm is not None
            else f"{method.upper()} degraded under transfer_alt medium mismatch."
        )
    if "dropout" in stratum:
        return (
            f"{method.upper()} aperture dropout sensitivity: dead elements increase sidelobes and reduce peak localization accuracy."
        )
    if "clipping" in stratum:
        return (
            f"{method.upper()} ADC clipping distortion: hard saturation injects artificial odd harmonics and broadens sidelobes."
        )
    if "coherent" in stratum:
        return (
            f"{method.upper()} coherent-pair interference: constructive/destructive summation merges or shifts closely spaced coherent sources."
        )
    if "long_exposure" in stratum and method == "atp":
        return (
            "ATP-PAM assumes short-wavelet timing; extended cavitation emissions invalidate fixed axial TOF gating."
        )
    if "timing_jitter" in stratum and method == "atp":
        return (
            "ATP-PAM sensitivity to trigger jitter exceeds short-pulse gating assumptions when jitter widens or shifts."
        )
    if "axial" in stratum or "lateral" in stratum:
        return (
            f"{method.upper()} Rayleigh/diffraction separation limit reached on unequal/close pair ({stratum}; recall {((recall or 0) * 100):.0f}%)."
        )
    return f"{method.upper()} elevated error or missed detections in '{stratum}'."


def run_pambench_validation(req: PAMBenchRunRequest) -> dict[str, Any]:
    """Run blind cross-solver validation against a PAMBench v0.1 suite directory."""
    started = perf_counter()
    suite_dir = Path(req.suite_dir).expanduser().resolve()
    info = _inspect_single_suite(suite_dir)
    manifest = json.loads((suite_dir / "manifest_public.json").read_text(encoding="utf-8"))
    entries = _select_entries(manifest["acquisitions"], list(req.splits), req.max_cases)
    if not entries:
        raise ValueError("No acquisitions match the selected splits in this PAMBench suite")

    peak_settings = PeakSettings(
        threshold_db=req.threshold_db,
        min_separation_m=req.min_separation_m,
        match_tolerance_m=req.match_tolerance_m,
        max_peaks=12,
    )

    # Phase 1: Blind reconstruction (ZERO access to gt_hidden)
    blind_outputs: list[dict[str, Any]] = []
    verified_count = 0
    for entry in entries:
        acq = _load_acquisition(suite_dir, entry, req.verify_checksums)
        if acq["checksum_ok"]:
            verified_count += 1
        maps, runtimes = _reconstruct_native_grid(acq, req)
        blind_outputs.append(
            {
                "condition_id": acq["condition_id"],
                "split": acq["split"],
                "c_nom_m_s": acq["c_nom"],
                "active_channels": int(np.sum(acq["channel_mask"])),
                "total_channels": int(len(acq["channel_mask"])),
                "grid_x": acq["grid_x"],
                "grid_z": acq["grid_z"],
                "maps": maps,
                "runtimes": runtimes,
                "checksum_ok": acq["checksum_ok"],
            }
        )

    # Phase 2: Post-hoc evaluation against gt_hidden (if available)
    gt_dir = suite_dir / "gt_hidden"
    val_null_max: dict[str, list[float]] = {m: [] for m in req.methods}

    # First pass for dev_val null threshold calibration
    for item in blind_outputs:
        gt_path = gt_dir / f"{item['condition_id']}.json"
        if not gt_path.is_file():
            continue
        gt = json.loads(gt_path.read_text(encoding="utf-8"))
        item["gt"] = gt
        if item["split"] == "dev_val" and len(gt.get("sources") or []) == 0:
            for m in req.methods:
                img = item["maps"].get(m)
                if img is not None:
                    val_null_max[m].append(float(np.max(img)))

    tau_by_method: dict[str, float | None] = {}
    for m in req.methods:
        vals = val_null_max[m]
        tau_by_method[m] = (max(vals) * 1.02 if max(vals) > 0 else 1e-12) if vals else None

    class _SrcProxy:
        def __init__(self, x_m: float, z_m: float):
            self.x_m = x_m
            self.z_m = z_m

    case_rows: list[dict[str, Any]] = []
    # Collectors per (method) and (method, split) and (method, stratum)
    pos_errors: dict[str, list[float]] = {m: [] for m in req.methods}
    lat_errors: dict[str, list[float]] = {m: [] for m in req.methods}
    ax_errors: dict[str, list[float]] = {m: [] for m in req.methods}
    fwhm_lat_vals: dict[str, list[float]] = {m: [] for m in req.methods}
    fwhm_ax_vals: dict[str, list[float]] = {m: [] for m in req.methods}
    tp_counts: dict[str, int] = {m: 0 for m in req.methods}
    fp_counts: dict[str, int] = {m: 0 for m in req.methods}
    fn_counts: dict[str, int] = {m: 0 for m in req.methods}
    weak_tp: dict[str, int] = {m: 0 for m in req.methods}
    weak_tot: dict[str, int] = {m: 0 for m in req.methods}
    null_tot: dict[str, int] = {m: 0 for m in req.methods}
    null_fa: dict[str, int] = {m: 0 for m in req.methods}
    runtimes_all: dict[str, list[float]] = {m: [] for m in req.methods}
    sep_points: dict[str, list[dict[str, float | str]]] = {m: [] for m in req.methods}

    split_buckets: dict[tuple[str, str], dict[str, Any]] = {}
    stratum_buckets: dict[tuple[str, str], dict[str, Any]] = {}

    for item in blind_outputs:
        gt = item.get("gt")
        stratum = str(gt.get("stratum", "unlabeled")) if gt else "unlabeled"
        sources_raw = list(gt.get("sources") or []) if gt else []
        n_sources = len(sources_raw)
        is_null = gt is not None and n_sources == 0
        src_objs = [_SrcProxy(float(s["x_m"]), float(s["z_m"])) for s in sources_raw]
        amp_ratio = gt.get("amplitude_ratio") if gt else None
        is_weak_pair = n_sources >= 2 and amp_ratio is not None and float(amp_ratio) < 0.8

        case_methods: dict[str, Any] = {}
        gx, gz = item["grid_x"], item["grid_z"]
        for m in req.methods:
            img = item["maps"].get(m)
            if img is None:
                case_methods[m] = {"status": "skipped", "reason": "Track B unavailable"}
                continue
            runtimes_all[m].append(float(item["runtimes"].get(m, 0.0)))
            peak_val = float(np.max(img))
            med_val = float(np.median(img[img > 0])) if np.any(img > 0) else 0.0
            peaks, _ = detect_peaks(img, gx, gz, peak_settings)

            tau = tau_by_method[m]
            if is_null:
                null_tot[m] += 1
                false_alarm = bool(tau is not None and peak_val > tau)
                if false_alarm:
                    null_fa[m] += 1
                case_methods[m] = {
                    "status": "null",
                    "max_value": _finite_float(peak_val),
                    "false_alarm": false_alarm,
                    "n_peaks": len(peaks),
                }
                continue

            if src_objs:
                truth_rows, scores = match_truth(peaks, src_objs, gx, gz, req.match_tolerance_m)
                n_tp = int(scores["matched_sources"] or 0)
                n_fp = int(scores["false_positive_peaks"] or 0)
                n_fn = int(scores["missed_sources"] or 0)
                tp_counts[m] += n_tp
                fp_counts[m] += n_fp
                fn_counts[m] += n_fn

                # Matched localization errors + global peak error
                case_errs: list[float] = []
                for t_row in truth_rows:
                    if t_row["status"] == "matched" and t_row["error_m"] is not None:
                        err_mm = float(t_row["error_m"]) * 1000.0
                        case_errs.append(err_mm)
                        pos_errors[m].append(err_mm)
                        p = peaks[t_row["peak_index"]]
                        lat_errors[m].append(abs(float(p["x_m"]) - float(t_row["x_m"])) * 1000.0)
                        ax_errors[m].append(abs(float(p["z_m"]) - float(t_row["z_m"])) * 1000.0)

                if is_weak_pair:
                    weak_tot[m] += 1
                    weak_idx = int(np.argmin([float(s["amplitude"]) for s in sources_raw]))
                    if truth_rows[weak_idx]["status"] == "matched":
                        weak_tp[m] += 1

                iz, ix = np.unravel_index(np.argmax(img), img.shape)
                lat_w = fwhm(gx, img[iz], ix) if n_sources == 1 and peak_val > 0 else None
                ax_w = fwhm(gz, img[:, ix], iz) if n_sources == 1 and peak_val > 0 else None
                if lat_w is not None:
                    fwhm_lat_vals[m].append(lat_w * 1000.0)
                if ax_w is not None:
                    fwhm_ax_vals[m].append(ax_w * 1000.0)

                mean_err_mm = (
                    sum(case_errs) / len(case_errs)
                    if case_errs
                    else float(
                        min(np.hypot(gx[ix] - s.x_m, gz[iz] - s.z_m) for s in src_objs) * 1000.0
                    )
                )
                case_recall = n_tp / max(1, n_sources)

                sb = split_buckets.setdefault(
                    (m, item["split"]),
                    {"errs": [], "lat": [], "ax": [], "tp": 0, "tot": 0, "null_fa": 0, "null_tot": 0},
                )
                sb["errs"].extend(case_errs if case_errs else [mean_err_mm])
                sb["tp"] += n_tp
                sb["tot"] += n_sources

                stb = stratum_buckets.setdefault(
                    (m, stratum),
                    {"errs": [], "tp": 0, "tot": 0},
                )
                stb["errs"].extend(case_errs if case_errs else [mean_err_mm])
                stb["tp"] += n_tp
                stb["tot"] += n_sources

                if gt.get("separation_m") is not None:
                    sep_points[m].append(
                        {
                            "separation_mm": float(gt["separation_m"]) * 1000.0,
                            "axis": str(gt.get("separation_axis") or "lateral"),
                            "recall": float(case_recall),
                            "error_mm": float(mean_err_mm),
                        }
                    )

                case_methods[m] = {
                    "status": "evaluated",
                    "matched": n_tp,
                    "total_sources": n_sources,
                    "recall": _finite_float(case_recall),
                    "error_mm": _finite_float(mean_err_mm),
                    "fwhm_lat_mm": _finite_float(lat_w * 1000.0 if lat_w is not None else None),
                    "fwhm_ax_mm": _finite_float(ax_w * 1000.0 if ax_w is not None else None),
                    "peak_to_median_db": _finite_float(
                        10.0 * math.log10(peak_val / max(med_val, 1e-30)) if peak_val > 0 else 0.0
                    ),
                }
            else:
                iz, ix = np.unravel_index(np.argmax(img), img.shape)
                case_methods[m] = {
                    "status": "unlabeled",
                    "peak_x_mm": _finite_float(gx[ix] * 1000.0),
                    "peak_z_mm": _finite_float(gz[iz] * 1000.0),
                    "n_peaks": len(peaks),
                    "peak_to_median_db": _finite_float(
                        10.0 * math.log10(peak_val / max(med_val, 1e-30)) if peak_val > 0 else 0.0
                    ),
                }

        # Record split nulls as well
        if is_null:
            for m in req.methods:
                if item["maps"].get(m) is not None:
                    sb = split_buckets.setdefault(
                        (m, item["split"]),
                        {"errs": [], "lat": [], "ax": [], "tp": 0, "tot": 0, "null_fa": 0, "null_tot": 0},
                    )
                    sb["null_tot"] += 1
                    if case_methods[m].get("false_alarm"):
                        sb["null_fa"] += 1

        case_rows.append(
            {
                "condition_id": item["condition_id"],
                "split": item["split"],
                "stratum": stratum,
                "n_sources": n_sources,
                "snr_db": _finite_float(gt.get("snr_db")) if gt else None,
                "dropout_fraction": _finite_float(gt.get("dropout_fraction", 0.0)) if gt else None,
                "clipped_fraction": _finite_float(gt.get("clipped_fraction", 0.0)) if gt else None,
                "c_nom_m_s": _finite_float(item["c_nom_m_s"]),
                "c_true_m_s": _finite_float(gt.get("true_sound_speed_m_s")) if gt else None,
                "active_channels": item["active_channels"],
                "total_channels": item["total_channels"],
                "checksum_ok": bool(item["checksum_ok"]),
                "methods": case_methods,
            }
        )

    method_summary: list[dict[str, Any]] = []
    error_curves: dict[str, list[dict[str, float]]] = {}
    for m in req.methods:
        errs = sorted(pos_errors[m])
        tot_truth = tp_counts[m] + fn_counts[m]
        recall = (tp_counts[m] / tot_truth) if tot_truth > 0 else None
        precision = (tp_counts[m] / (tp_counts[m] + fp_counts[m])) if (tp_counts[m] + fp_counts[m]) > 0 else None
        method_summary.append(
            {
                "method": m,
                "evaluated_cases": len(runtimes_all[m]),
                "eucl_err_median_mm": _finite_float(np.median(errs)) if errs else None,
                "eucl_err_p90_mm": _finite_float(np.percentile(errs, 90)) if errs else None,
                "lat_err_median_mm": _finite_float(np.median(lat_errors[m])) if lat_errors[m] else None,
                "ax_err_median_mm": _finite_float(np.median(ax_errors[m])) if ax_errors[m] else None,
                "fwhm_lat_mm": _finite_float(np.median(fwhm_lat_vals[m])) if fwhm_lat_vals[m] else None,
                "fwhm_ax_mm": _finite_float(np.median(fwhm_ax_vals[m])) if fwhm_ax_vals[m] else None,
                "recall": _finite_float(recall),
                "precision": _finite_float(precision),
                "weak_source_recall": (
                    _finite_float(weak_tp[m] / weak_tot[m]) if weak_tot[m] > 0 else None
                ),
                "null_far": (
                    _finite_float(null_fa[m] / null_tot[m])
                    if null_tot[m] > 0 and tau_by_method[m] is not None
                    else None
                ),
                "runtime_median_ms": _finite_float(np.median(runtimes_all[m])) if runtimes_all[m] else None,
            }
        )
        if errs:
            n_e = len(errs)
            error_curves[m] = [
                {"error_mm": float(val), "cdf": float((idx + 1) / n_e)}
                for idx, val in enumerate(errs)
            ]
        else:
            error_curves[m] = []

    stratum_breakdown: list[dict[str, Any]] = []
    failure_modes: list[dict[str, Any]] = []
    for (m, stratum), bucket in sorted(stratum_buckets.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        rec = bucket["tp"] / bucket["tot"] if bucket["tot"] > 0 else None
        med_err = float(np.median(bucket["errs"])) if bucket["errs"] else None
        degraded = bool((rec is not None and rec < 0.80) or (med_err is not None and med_err > 1.5))
        stratum_breakdown.append(
            {
                "method": m,
                "stratum": stratum,
                "truth_count": int(bucket["tot"]),
                "matched_count": int(bucket["tp"]),
                "recall": _finite_float(rec),
                "eucl_err_median_mm": _finite_float(med_err),
                "degraded": degraded,
            }
        )
        if degraded:
            failure_modes.append(
                {
                    "method": m,
                    "stratum": stratum,
                    "recall": _finite_float(rec),
                    "eucl_err_median_mm": _finite_float(med_err),
                    "explanation": _diagnose_failure(stratum, m, rec, med_err),
                }
            )

    ref_rows = _parse_reference_csv(
        Path(info["reference_csv_path"]) if info["reference_csv_path"] else None
    )
    reference_comparison: list[dict[str, Any]] = []
    for rr in ref_rows:
        m = rr["studio_method"]
        sp = rr["split"]
        if (m, sp) not in split_buckets:
            continue
        sb = split_buckets[(m, sp)]
        st_err = float(np.median(sb["errs"])) if sb["errs"] else None
        st_rec = sb["tp"] / sb["tot"] if sb["tot"] > 0 else None
        st_far = (
            sb["null_fa"] / sb["null_tot"]
            if sb["null_tot"] > 0 and tau_by_method.get(m) is not None
            else None
        )
        delta_err = (
            st_err - rr["ref_eucl_err_median_mm"]
            if st_err is not None and rr["ref_eucl_err_median_mm"] is not None
            else None
        )
        reference_comparison.append(
            {
                "split": sp,
                "studio_method": m,
                "ref_method": rr["ref_method"],
                "studio_eucl_err_mm": _finite_float(st_err),
                "ref_eucl_err_mm": _finite_float(rr["ref_eucl_err_median_mm"]),
                "delta_err_mm": _finite_float(delta_err),
                "studio_recall": _finite_float(st_rec),
                "ref_recall": _finite_float(rr["ref_recall"]),
                "studio_null_far": _finite_float(st_far),
                "ref_null_far": _finite_float(rr["ref_null_far"]),
            }
        )

    return {
        "identity": IDENTITY,
        "beta_notice": BETA_NOTICE,
        "suite_name": info["suite_name"],
        "suite_dir": info["suite_dir"],
        "tier": info["lab_manifest"].get("tier", "unknown"),
        "label_provenance": info["label_provenance_by_endpoint"],
        "n_cases_evaluated": len(case_rows),
        "verified_checksums": verified_count,
        "total_runtime_ms": float((perf_counter() - started) * 1000.0),
        "method_summary": method_summary,
        "stratum_breakdown": stratum_breakdown,
        "failure_modes": failure_modes,
        "error_curves": error_curves,
        "separation_points": sep_points,
        "reference_comparison": reference_comparison,
        "cases": case_rows,
    }


def _derive_studio_arrays(elem_pos: np.ndarray) -> tuple[list[ReceiveArray], float]:
    n_ch = int(elem_pos.shape[0])
    diffs = np.diff(elem_pos[:, [0, 2]], axis=0)
    steps = np.linalg.norm(diffs, axis=1)
    mean_step = float(np.mean(steps)) if len(steps) else 0.0003
    if (
        len(steps) >= 1
        and 0.00005 <= mean_step <= 0.002
        and np.allclose(diffs, diffs[0], rtol=1e-4, atol=1e-7)
        and np.all(np.abs(elem_pos[:, 1]) <= 1e-6)
    ):
        cx = float(np.mean(elem_pos[:, 0]))
        cz = float(np.mean(elem_pos[:, 2]))
        angle_rad = math.atan2(float(diffs[0, 1]), float(diffs[0, 0]))
        angle_deg = max(-180.0, min(180.0, math.degrees(angle_rad)))
        return (
            [
                ReceiveArray(
                    name="PAMBench Array 1",
                    elements=n_ch,
                    pitch_m=round(mean_step, 7),
                    x_m=max(-0.1, min(0.1, cx)),
                    z_m=max(-0.1, min(0.15, cz)),
                    angle_deg=round(angle_deg, 4),
                    shape="linear",
                )
            ],
            round(mean_step, 7),
        )

    cx = float(np.mean(elem_pos[:, 0]))
    cz = float(np.mean(elem_pos[:, 2]))
    rel = [
        (
            max(-0.15, min(0.15, float(x - cx))),
            max(-0.15, min(0.15, float(z - cz))),
        )
        for x, z in elem_pos[:, [0, 2]]
    ]
    return (
        [
            ReceiveArray(
                name="PAMBench Custom Array",
                elements=n_ch,
                pitch_m=max(0.00005, min(0.002, mean_step)),
                x_m=max(-0.1, min(0.1, cx)),
                z_m=max(-0.1, min(0.15, cz)),
                angle_deg=0.0,
                shape="custom",
                element_xz_m=rel,
            )
        ],
        max(0.00005, min(0.002, mean_step)),
    )


def import_pambench_case(project, req: PAMBenchImportRequest) -> dict[str, Any]:
    """Import a single PAMBench acquisition HDF5 into a real immutable Studio simulated run."""
    suite_dir = Path(req.suite_dir).expanduser().resolve()
    manifest_path = suite_dir / "manifest_public.json"
    if not manifest_path.is_file():
        raise ValueError(f"No manifest_public.json found in {suite_dir}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entry = next(
        (e for e in manifest.get("acquisitions", []) if e.get("condition_id") == req.condition_id),
        None,
    )
    if entry is None:
        raise ValueError(f"Condition '{req.condition_id}' not found in manifest")

    acq = _load_acquisition(suite_dir, entry, req.verify_checksum)
    rf_sc = np.ascontiguousarray(acq["rf"].T, dtype=np.float64)  # (n_samples, n_channels)
    n_samples, n_channels = rf_sc.shape
    if n_channels < 4 or n_channels > 1024 or n_samples < 512 or n_samples > 16384:
        raise ValueError(
            f"Unsupported RF shape [{n_samples}, {n_channels}] for Studio Config (requires 512..16384 × 4..1024)"
        )

    arrays, pitch_m = _derive_studio_arrays(acq["elem_pos"])
    active_idx = (
        [int(i) for i in np.flatnonzero(acq["channel_mask"])]
        if not np.all(acq["channel_mask"])
        else None
    )

    fs_val = max(1e6, min(100e6, acq["fs"]))
    c_val = max(300.0, min(3000.0, acq["c_nom"]))
    cap_t0 = max(-100e-6, min(100e-6, acq["t0"]))
    t_end = cap_t0 + (n_samples - 1) / fs_val
    dur_s = 1e-6

    gx, gz = acq["grid_x"], acq["grid_z"]
    gt_path = suite_dir / "gt_hidden" / f"{req.condition_id}.json"
    gt = json.loads(gt_path.read_text(encoding="utf-8")) if gt_path.is_file() else None

    sources_cfg: list[dict[str, Any]] = []
    if gt and gt.get("sources"):
        for s in gt["sources"][:8]:
            onset_clamped = max(0.0, min(100e-6, float(s.get("true_onset_s", cap_t0))))
            sources_cfg.append(
                {
                    "x_m": max(-0.1, min(0.1, float(s["x_m"]))),
                    "z_m": max(0.001, min(0.15, float(s["z_m"]))),
                    "emission_s": onset_clamped,
                    "amplitude": max(0.05, min(10.0, float(s.get("amplitude", 1.0)))),
                }
            )
    else:
        sources_cfg = [
            {
                "x_m": float(0.5 * (gx[0] + gx[-1])),
                "z_m": max(0.001, float(0.5 * (gz[0] + gz[-1]))),
                "emission_s": max(0.0, min(100e-6, cap_t0)),
                "amplitude": 1.0,
            }
        ]

    # Clamp imported emission_s so Config capture arrival bounds stay satisfied
    for s_item in sources_cfg:
        dists = np.linalg.norm(
            acq["elem_pos"] - np.array([s_item["x_m"], 0.0, s_item["z_m"]], dtype=np.float64),
            axis=1,
        )
        lo_em = cap_t0 + 0.5 * dur_s - float(dists.min()) / c_val + 1e-7
        hi_em = t_end - 0.5 * dur_s - float(dists.max()) / c_val - 1e-7
        if lo_em <= hi_em:
            s_item["emission_s"] = max(0.0, min(100e-6, max(lo_em, min(hi_em, s_item["emission_s"]))))

    center_freq = (
        float(gt["sources"][0]["center_freq_hz"])
        if gt and gt.get("sources") and gt["sources"][0].get("center_freq_hz")
        else float(0.5 * (acq["usable_band"][0] + acq["usable_band"][1]))
    )
    center_freq = max(0.1e6, min(10e6, center_freq))

    # Choose passive gate start/end/stride respecting Config 512-sample & 4*f_c bounds
    max_stride_freq = max(1, min(16, int(math.floor(fs_val / (4.0 * center_freq)))))
    em_ref = float(sources_cfg[0]["emission_s"])
    gate_start = max(0.0, min(95e-6, em_ref - 0.5 * dur_s))
    raw_span = max(4.0 / fs_val, min(400e-6 - gate_start, max(4e-6, (t_end - cap_t0) * 0.45)))
    req_stride = int(math.ceil(raw_span * fs_val / 500.0))
    gate_stride = max(1, min(max_stride_freq, req_stride))
    max_gate_span = 500.0 * gate_stride / fs_val
    gate_end = max(gate_start + 2.0 / fs_val, min(400e-6, gate_start + min(raw_span, max_gate_span)))

    nyq = 0.5 * fs_val
    processing_cfg = None
    if req.apply_bandpass_preset:
        f_lo = max(1e3, min(acq["usable_band"][0], nyq * 0.90))
        f_hi = max(f_lo + 1e3, min(acq["usable_band"][1], nyq * 0.96))
        processing_cfg = {
            "remove_dc": True,
            "detrend_linear": False,
            "filter_kind": "bandpass",
            "low_hz": f_lo,
            "high_hz": f_hi,
            "order": 4,
            "notch_hz": None,
            "notch_q": 30,
        }

    cfg = Config.model_validate(
        {
            "schema_version": "1.0",
            "arrays": [a.model_dump() for a in arrays],
            "channels": n_channels,
            "pitch_m": pitch_m,
            "sound_speed_m_s": c_val,
            "sampling_hz": fs_val,
            "samples": n_samples,
            "capture_t0_s": cap_t0,
            "frequency_hz": center_freq,
            "duration_s": dur_s,
            "emission_kind": "pulse",
            "bandpass_hz": None,
            "spreading": False,
            "snr_db": None,
            "seed": 0,
            "sources": sources_cfg,
            "active_channels": active_idx,
            "processing": processing_cfg,
            "grid_x_min_m": max(-0.1, float(gx[0])),
            "grid_x_max_m": min(0.1, float(gx[-1])),
            "grid_z_min_m": max(0.001, float(gz[0])),
            "grid_z_max_m": min(0.15, float(gz[-1])),
            "grid_n": max(17, min(192, max(len(gx), len(gz)))),
            "gate_start_s": gate_start,
            "gate_end_s": gate_end,
            "gate_stride": gate_stride,
        }
    )

    sim_meta = {
        "id": "pambench_import",
        "adapter_version": IDENTITY["version"],
        "status": "beta",
        "suite_name": manifest.get("suite_name", suite_dir.name),
        "condition_id": req.condition_id,
        "split": acq["split"],
        "rf_sha256": entry["rf_sha256"],
        "is_null_noise": bool(gt is not None and len(gt.get("sources") or []) == 0),
        "stratum": gt.get("stratum") if gt else None,
        "note": re.sub(r"\s+", " ", BETA_NOTICE).strip(),
    }
    run_id = project.begin(cfg)
    project.save_rf(run_id, rf_sc, cfg, simulation=sim_meta)
    project.finish(
        run_id,
        "simulated",
        {
            "methods": {},
            "runtime_ms": 0.0,
            "rf_bytes": int(rf_sc.nbytes),
            "map_bytes": 0,
            "rf_rms": float(np.sqrt(np.mean(rf_sc**2))),
            "rf_peak": float(np.max(np.abs(rf_sc))),
            "pambench": sim_meta,
        },
    )
    return project.run(run_id)


def pambench_csv(report: dict[str, Any]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["# PAM Research Studio — Beta PAMBench v0.1 Validation Export"])
    writer.writerow(["suite_name", report["suite_name"], "tier", report["tier"]])
    writer.writerow(["n_cases_evaluated", report["n_cases_evaluated"], "verified_checksums", report["verified_checksums"]])
    writer.writerow([])
    writer.writerow(
        [
            "method",
            "evaluated_cases",
            "eucl_err_median_mm",
            "eucl_err_p90_mm",
            "lat_err_median_mm",
            "ax_err_median_mm",
            "fwhm_lat_mm",
            "fwhm_ax_mm",
            "recall",
            "precision",
            "weak_source_recall",
            "null_far",
            "runtime_median_ms",
        ]
    )
    for row in report["method_summary"]:
        writer.writerow(
            [
                row["method"],
                row["evaluated_cases"],
                row["eucl_err_median_mm"],
                row["eucl_err_p90_mm"],
                row["lat_err_median_mm"],
                row["ax_err_median_mm"],
                row["fwhm_lat_mm"],
                row["fwhm_ax_mm"],
                row["recall"],
                row["precision"],
                row["weak_source_recall"],
                row["null_far"],
                row["runtime_median_ms"],
            ]
        )
    writer.writerow([])
    writer.writerow(["condition_id", "split", "stratum", "n_sources", "snr_db", "c_nom_m_s", "c_true_m_s", "method", "status", "error_mm", "recall"])
    for case in report["cases"]:
        for m, stats in case["methods"].items():
            writer.writerow(
                [
                    case["condition_id"],
                    case["split"],
                    case["stratum"],
                    case["n_sources"],
                    case["snr_db"],
                    case["c_nom_m_s"],
                    case["c_true_m_s"],
                    m,
                    stats.get("status"),
                    stats.get("error_mm"),
                    stats.get("recall"),
                ]
            )
    return buf.getvalue()
