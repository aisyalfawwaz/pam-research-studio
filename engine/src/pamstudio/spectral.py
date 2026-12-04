"""Descriptive frequency-resolved cavitation spectra and band-selective PAM maps."""

import csv
import io
import json
from time import perf_counter
from typing import Literal

import h5py
import numpy as np
from pydantic import Field, model_validator
from scipy.signal import get_window

from .geometry import receivers
from .models import Config, StrictModel

IDENTITY = {"id": "pam.spectral.cavitation", "version": "1.0.0"}

DESCRIPTIVE_NOTE = (
    "Descriptive frequency-band spectral energies and band-selective passive acoustic maps. "
    "Spectral indices do NOT constitute clinical, safety, blood-brain barrier opening, "
    "or biological cavitation classifications."
)

SpectralBand = Literal[
    "fullband",
    "subharmonic",
    "fundamental",
    "harmonic",
    "ultraharmonic",
    "broadband",
    "custom",
]

BAND_LABELS: dict[str, str] = {
    "fullband": "Full band (AC)",
    "subharmonic": "Subharmonic (0.5 f0)",
    "fundamental": "Fundamental (f0)",
    "harmonic": "Harmonics (k f0)",
    "ultraharmonic": "Ultraharmonics ((k + 0.5) f0)",
    "broadband": "Broadband (tonal-excluded)",
    "custom": "Custom band",
}


class SpectralSettings(StrictModel):
    signal: Literal["raw", "processed"] = "raw"
    fundamental_hz: float | None = Field(default=None, gt=0, le=20e6)
    bandwidth_hz: float = Field(default=150_000.0, ge=10_000.0, le=2_000_000.0)
    max_harmonic: int = Field(default=5, ge=2, le=10)
    broadband_low_hz: float | None = Field(default=None, gt=0, le=50e6)
    broadband_high_hz: float | None = Field(default=None, gt=0, le=50e6)
    window: Literal["hann", "blackmanharris", "hamming"] = "hann"
    map_band: SpectralBand = "fundamental"
    map_method: Literal["das", "tea"] = "tea"
    custom_low_hz: float | None = Field(default=None, gt=0, le=50e6)
    custom_high_hz: float | None = Field(default=None, gt=0, le=50e6)

    @model_validator(mode="after")
    def validate_bands(self):
        if (self.custom_low_hz is None) != (self.custom_high_hz is None):
            raise ValueError("Provide both custom_low_hz and custom_high_hz for a custom band")
        if self.map_band == "custom":
            if self.custom_low_hz is None or self.custom_high_hz is None:
                raise ValueError("Custom spectral map band requires custom_low_hz and custom_high_hz")
        if (
            self.custom_low_hz is not None
            and self.custom_high_hz is not None
            and self.custom_low_hz >= self.custom_high_hz
        ):
            raise ValueError("custom_low_hz must be strictly less than custom_high_hz")
        if (
            self.broadband_low_hz is not None
            and self.broadband_high_hz is not None
            and self.broadband_low_hz >= self.broadband_high_hz
        ):
            raise ValueError("broadband_low_hz must be strictly less than broadband_high_hz")
        return self


def _load_run_rf(project, run_id: str, signal: Literal["raw", "processed"]):
    run = project.run(run_id)
    if run["status"] not in ("simulated", "complete"):
        raise ValueError("Choose a simulated or reconstructed run for spectral analysis")
    cfg = Config.model_validate(run["config"])
    channels = cfg.active_channels if cfg.active_channels is not None else list(range(cfg.channels))
    if len(channels) < 2 or min(channels) < 0 or max(channels) >= cfg.channels:
        raise ValueError("Spectral analysis requires at least two valid active channels")
    rf_key = "rf_processed" if signal == "processed" else "rf"
    with h5py.File(project.file(run_id), "r") as src:
        if rf_key not in src:
            if signal == "processed":
                raise ValueError(
                    "This run has no conditioned RF; select raw RF or run with receive conditioning"
                )
            raise ValueError(
                "Raw RF was excluded from this imported package; rerun the synthetic configuration"
            )
        rf = np.asarray(src[rf_key][0], dtype=np.float64)
        if rf.shape != (cfg.samples, cfg.channels):
            raise ValueError("Stored RF shape does not match run configuration")
        if not np.isrealobj(rf) or not np.isfinite(rf).all():
            raise ValueError("Spectral analysis requires finite real RF data")
        analysis_raw = src.attrs.get("analysis_json")
        if analysis_raw:
            analysis_opts = json.loads(analysis_raw)
        else:
            analysis_opts = (run.get("provenance") or {}).get("reconstruction_options") or {}
        medium = {"hu": src["medium/hu"][:]} if "medium/hu" in src else None
    return run, cfg, rf, channels, analysis_opts, medium


def _subtract_intervals(
    base: tuple[float, float], exclusions: list[tuple[float, float]]
) -> list[list[float]]:
    base_lo, base_hi = base
    if base_lo >= base_hi:
        return []
    clipped = sorted(
        (max(base_lo, lo), min(base_hi, hi)) for lo, hi in exclusions if hi > base_lo and lo < base_hi
    )
    merged: list[list[float]] = []
    for lo, hi in clipped:
        if lo >= hi:
            continue
        if merged and lo <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    out: list[list[float]] = []
    cursor = base_lo
    for lo, hi in merged:
        if cursor < lo:
            out.append([float(cursor), float(lo)])
        cursor = max(cursor, hi)
    if cursor < base_hi:
        out.append([float(cursor), float(base_hi)])
    return out


def _safe_ratio_db(num: float, den: float, floor: float = -120.0) -> float | None:
    if not (np.isfinite(num) and np.isfinite(den)) or num <= 0.0 or den <= 0.0:
        return None
    ratio = num / den
    if not np.isfinite(ratio) or ratio <= 0.0:
        return None
    val = 10.0 * float(np.log10(ratio))
    return float(max(floor, min(120.0, val)))


def _intervals_to_mask(freqs: np.ndarray, intervals: list[list[float]]) -> np.ndarray:
    mask = np.zeros(freqs.shape, dtype=bool)
    for lo, hi in intervals:
        mask |= (freqs > 0.0) & (freqs >= lo) & (freqs <= hi)
    return mask


def _build_band_specs(freqs: np.ndarray, fs: float, cfg: Config, settings: SpectralSettings):
    nyquist = fs / 2.0
    f0 = float(settings.fundamental_hz if settings.fundamental_hz is not None else cfg.frequency_hz)
    bw = float(settings.bandwidth_hz)
    warnings_list: list[str] = []

    if 2.0 * bw >= 0.5 * f0:
        warnings_list.append(
            "Band half-width overlaps adjacent subharmonic/ultraharmonic/harmonic windows "
            "(2 * bandwidth_hz >= 0.5 * fundamental_hz); reduce bandwidth_hz for cleaner separation."
        )

    tonal_exclusions: list[tuple[float, float]] = []

    def tonal_window(center: float) -> tuple[float, float]:
        lo = max(0.0, center - bw)
        hi = center + bw
        tonal_exclusions.append((lo, hi))
        return lo, hi

    # Subharmonic: 0.5 * f0
    sub_center = 0.5 * f0
    sub_lo, sub_hi = tonal_window(sub_center)
    if sub_center < nyquist:
        sub_intervals = [[float(sub_lo), float(min(nyquist, sub_hi))]] if min(nyquist, sub_hi) > sub_lo else []
        sub_resolved: list[float] = [0.5]
        sub_aliased: list[float] = []
        sub_valid = sub_hi <= nyquist
        if sub_hi > nyquist:
            warnings_list.append(
                f"Subharmonic upper edge ({sub_hi / 1e6:.3f} MHz) exceeds Nyquist ({nyquist / 1e6:.3f} MHz)."
            )
    else:
        sub_intervals = []
        sub_resolved = []
        sub_aliased = [0.5]
        sub_valid = False
        warnings_list.append(
            f"Subharmonic (0.5 f0 = {sub_center / 1e6:.3f} MHz) lies at or above Nyquist ({nyquist / 1e6:.3f} MHz)."
        )

    # Fundamental: f0
    fund_lo, fund_hi = tonal_window(f0)
    if f0 < nyquist:
        fund_intervals = [[float(fund_lo), float(min(nyquist, fund_hi))]] if min(nyquist, fund_hi) > fund_lo else []
        fund_resolved: list[float] = [1]
        fund_aliased: list[float] = []
        fund_valid = fund_hi <= nyquist
        if fund_hi > nyquist:
            warnings_list.append(
                f"Fundamental upper edge ({fund_hi / 1e6:.3f} MHz) exceeds Nyquist ({nyquist / 1e6:.3f} MHz)."
            )
    else:
        fund_intervals = []
        fund_resolved = []
        fund_aliased = [1]
        fund_valid = False
        warnings_list.append(
            f"Fundamental ({f0 / 1e6:.3f} MHz) lies at or above Nyquist ({nyquist / 1e6:.3f} MHz)."
        )

    # Harmonics: k * f0 for k = 2 .. max_harmonic
    harm_intervals: list[list[float]] = []
    harm_resolved: list[float] = []
    harm_aliased: list[float] = []
    for k in range(2, settings.max_harmonic + 1):
        center = k * f0
        lo, hi = tonal_window(center)
        if center < nyquist:
            harm_resolved.append(k)
            hi_clip = min(nyquist, hi)
            if hi_clip > lo:
                harm_intervals.append([float(lo), float(hi_clip)])
        else:
            harm_aliased.append(k)
    harm_valid = len(harm_resolved) > 0 and len(harm_aliased) == 0
    if harm_aliased:
        warnings_list.append(
            f"Harmonic orders {harm_aliased} exceed Nyquist ({nyquist / 1e6:.3f} MHz) and are excluded."
        )

    # Ultraharmonics: (k + 0.5) * f0 for k = 1 .. max_harmonic - 1
    ultra_intervals: list[list[float]] = []
    ultra_resolved: list[float] = []
    ultra_aliased: list[float] = []
    for k in range(1, settings.max_harmonic):
        order = k + 0.5
        center = order * f0
        lo, hi = tonal_window(center)
        if center < nyquist:
            ultra_resolved.append(order)
            hi_clip = min(nyquist, hi)
            if hi_clip > lo:
                ultra_intervals.append([float(lo), float(hi_clip)])
        else:
            ultra_aliased.append(order)
    ultra_valid = len(ultra_resolved) > 0 and len(ultra_aliased) == 0
    if ultra_aliased:
        warnings_list.append(
            f"Ultraharmonic orders {ultra_aliased} exceed Nyquist ({nyquist / 1e6:.3f} MHz) and are excluded."
        )

    # Broadband: [bb_lo, bb_hi] strictly excluding all tonal windows
    bb_lo = (
        float(settings.broadband_low_hz)
        if settings.broadband_low_hz is not None
        else max(0.25 * f0, 0.1e6)
    )
    bb_hi_raw = (
        float(settings.broadband_high_hz)
        if settings.broadband_high_hz is not None
        else min(0.9 * nyquist, (settings.max_harmonic + 0.5) * f0)
    )
    if settings.broadband_high_hz is not None and settings.broadband_high_hz > nyquist:
        warnings_list.append(
            f"Broadband upper bound ({bb_hi_raw / 1e6:.3f} MHz) exceeds Nyquist ({nyquist / 1e6:.3f} MHz) and is clipped."
        )
    bb_hi = min(bb_hi_raw, nyquist)
    bb_intervals = _subtract_intervals((bb_lo, bb_hi), tonal_exclusions) if bb_lo < bb_hi else []

    sub_mask = _intervals_to_mask(freqs, sub_intervals)
    fund_mask = _intervals_to_mask(freqs, fund_intervals)
    harm_mask = _intervals_to_mask(freqs, harm_intervals)
    ultra_mask = _intervals_to_mask(freqs, ultra_intervals)
    tonal_mask = sub_mask | fund_mask | harm_mask | ultra_mask
    for lo, hi in tonal_exclusions:
        tonal_mask |= (freqs > 0.0) & (freqs >= lo) & (freqs <= hi)
    bb_mask = (freqs > 0.0) & (freqs >= bb_lo) & (freqs <= bb_hi) & (~tonal_mask)
    bb_valid = (bb_lo < bb_hi_raw <= nyquist) and bool(np.any(bb_mask))
    if not np.any(bb_mask):
        warnings_list.append(
            "Broadband mask contains zero frequency bins after tonal exclusion; adjust broadband bounds or bandwidth_hz."
        )

    full_intervals = [[float(freqs[1]) if len(freqs) > 1 else 0.0, float(nyquist)]]
    full_mask = freqs > 0.0

    specs: dict[str, dict] = {
        "fullband": {
            "intervals": full_intervals,
            "mask": full_mask,
            "nyquist_valid": True,
            "resolved_orders": [],
            "aliased_orders": [],
        },
        "subharmonic": {
            "intervals": sub_intervals,
            "mask": sub_mask,
            "nyquist_valid": sub_valid,
            "resolved_orders": sub_resolved,
            "aliased_orders": sub_aliased,
        },
        "fundamental": {
            "intervals": fund_intervals,
            "mask": fund_mask,
            "nyquist_valid": fund_valid,
            "resolved_orders": fund_resolved,
            "aliased_orders": fund_aliased,
        },
        "harmonic": {
            "intervals": harm_intervals,
            "mask": harm_mask,
            "nyquist_valid": harm_valid,
            "resolved_orders": harm_resolved,
            "aliased_orders": harm_aliased,
        },
        "ultraharmonic": {
            "intervals": ultra_intervals,
            "mask": ultra_mask,
            "nyquist_valid": ultra_valid,
            "resolved_orders": ultra_resolved,
            "aliased_orders": ultra_aliased,
        },
        "broadband": {
            "intervals": bb_intervals,
            "mask": bb_mask,
            "nyquist_valid": bb_valid,
            "resolved_orders": [],
            "aliased_orders": [],
        },
    }

    if settings.custom_low_hz is not None and settings.custom_high_hz is not None:
        c_lo = float(settings.custom_low_hz)
        c_hi_raw = float(settings.custom_high_hz)
        if c_lo >= nyquist:
            raise ValueError(
                f"Custom band [{c_lo:.0f}, {c_hi_raw:.0f}] Hz lies completely at or above Nyquist ({nyquist:.0f} Hz)"
            )
        if c_hi_raw > nyquist:
            warnings_list.append(
                f"Custom band upper bound ({c_hi_raw / 1e6:.3f} MHz) exceeds Nyquist ({nyquist / 1e6:.3f} MHz) and is clipped."
            )
        c_hi = min(c_hi_raw, nyquist)
        c_intervals = [[c_lo, c_hi]]
        specs["custom"] = {
            "intervals": c_intervals,
            "mask": _intervals_to_mask(freqs, c_intervals),
            "nyquist_valid": c_hi_raw <= nyquist,
            "resolved_orders": [],
            "aliased_orders": [],
        }

    return f0, nyquist, specs, warnings_list


def _bandpass_weights(
    freqs: np.ndarray,
    df: float,
    bw: float,
    band: SpectralBand,
    specs: dict[str, dict],
) -> np.ndarray:
    if band == "fullband":
        weights = np.zeros(freqs.shape, dtype=np.float64)
        weights[freqs > 0.0] = 1.0
        return weights
    intervals = specs[band]["intervals"]
    weights = np.zeros(freqs.shape, dtype=np.float64)
    if not intervals:
        return weights
    base_edge = min(bw * 0.2, 2.0 * df)
    for lo, hi in intervals:
        width = hi - lo
        if width <= 0.0:
            continue
        edge = min(base_edge, 0.25 * width)
        w = np.zeros(freqs.shape, dtype=np.float64)
        if edge > 0.0:
            rise = (freqs >= lo) & (freqs < lo + edge)
            flat = (freqs >= lo + edge) & (freqs <= hi - edge)
            fall = (freqs > hi - edge) & (freqs <= hi)
            w[rise] = 0.5 * (1.0 - np.cos(np.pi * (freqs[rise] - lo) / edge))
            w[flat] = 1.0
            w[fall] = 0.5 * (1.0 - np.cos(np.pi * (hi - freqs[fall]) / edge))
        else:
            w[(freqs >= lo) & (freqs <= hi)] = 1.0
        weights = np.maximum(weights, w)
    weights[0] = 0.0
    return np.clip(weights, 0.0, 1.0)


def _zero_map_result(cfg: Config, settings: SpectralSettings, receive_model: str, runtime_ms: float):
    x = np.linspace(cfg.grid_x_min_m, cfg.grid_x_max_m, cfg.grid_n)
    z = np.linspace(cfg.grid_z_min_m, cfg.grid_z_max_m, cfg.grid_n)
    image = np.zeros((cfg.grid_n, cfg.grid_n), dtype=np.float64)
    summary = {
        "band": settings.map_band,
        "method": settings.map_method,
        "grid_n": cfg.grid_n,
        "x_min_m": float(x[0]),
        "x_max_m": float(x[-1]),
        "z_min_m": float(z[0]),
        "z_max_m": float(z[-1]),
        "peak_x_m": None,
        "peak_z_m": None,
        "localization_error_m": None,
        "map_peak_linear": 0.0,
        "receive_model": receive_model,
        "runtime_ms": float(runtime_ms),
        "warnings": ["No nonzero signal energy isolated in the selected spectral band."],
    }
    return image, summary


def _compute_spectral_map(
    cfg: Config,
    rf: np.ndarray,
    channels: list[int],
    analysis_opts: dict,
    medium: dict | None,
    settings: SpectralSettings,
    freqs: np.ndarray,
    df: float,
    specs: dict[str, dict],
) -> tuple[np.ndarray, dict]:
    started = perf_counter()
    model_cfg = cfg
    assumed_c = analysis_opts.get("assumed_sound_speed_m_s")
    assumed_offsets = analysis_opts.get("assumed_receiver_offsets_m")
    if assumed_c is not None or assumed_offsets is not None:
        values = cfg.model_dump()
        if assumed_c is not None:
            values["sound_speed_m_s"] = assumed_c
        if assumed_offsets is not None:
            values["receiver_offsets_m"] = assumed_offsets
        model_cfg = Config.model_validate(values)

    receive_model = str(analysis_opts.get("receive_model", "homogeneous"))
    ray_step_m = float(analysis_opts.get("ray_step_m", 0.00025))
    use_ct = receive_model == "ct_slowness" and cfg.ct is not None and medium is not None
    effective_receive_model = "ct_slowness" if use_ct else "homogeneous"

    dt = cfg.gate_stride / cfg.sampling_hz
    gate = (
        cfg.gate_start_s
        + np.arange(int(np.floor((cfg.gate_end_s - cfg.gate_start_s) / dt)) + 1) * dt
    )
    if len(gate) < 2:
        raise ValueError("The reconstruction gate must contain at least two temporal samples")

    rf_active = rf[:, channels]
    rf_centered = rf_active - np.mean(rf_active, axis=0, keepdims=True)
    weights = _bandpass_weights(freqs, df, float(settings.bandwidth_hz), settings.map_band, specs)
    if not np.any(weights > 0.0):
        return _zero_map_result(
            cfg, settings, effective_receive_model, (perf_counter() - started) * 1000.0
        )

    n_samples = rf_centered.shape[0]
    rf_filtered = np.fft.irfft(np.fft.rfft(rf_centered, axis=0) * weights[:, None], n=n_samples, axis=0)
    if not np.isfinite(rf_filtered).all() or float(np.max(np.abs(rf_filtered))) <= 0.0:
        return _zero_map_result(
            cfg, settings, effective_receive_model, (perf_counter() - started) * 1000.0
        )

    positions = receivers(model_cfg)
    x = np.linspace(cfg.grid_x_min_m, cfg.grid_x_max_m, cfg.grid_n)
    z = np.linspace(cfg.grid_z_min_m, cfg.grid_z_max_m, cfg.grid_n)
    xx, zz = np.meshgrid(x, z)
    points = np.column_stack([xx.ravel(), np.zeros(xx.size), zz.ravel()])
    time = cfg.capture_t0_s + np.arange(cfg.samples) / cfg.sampling_hz
    out = np.zeros(len(points), dtype=np.float64)

    chunk = 64
    for start in range(0, len(points), chunk):
        block = points[start : start + chunk]
        distances = np.linalg.norm(block[:, None, :] - positions[None, channels, :], axis=2)
        if use_ct:
            from .travel import ct_delays

            delays = ct_delays(block, positions[channels], model_cfg, medium, ray_step_m)
        else:
            delays = distances / model_cfg.sound_speed_m_s
        summed = np.zeros((len(block), len(gate)), dtype=np.float64)
        for j in range(len(channels)):
            query = gate[None, :] + delays[:, j, None]
            scale = distances[:, j, None] / 0.03 if cfg.spreading else 1.0
            summed += (
                np.interp(query.ravel(), time, rf_filtered[:, j], left=0.0, right=0.0).reshape(
                    query.shape
                )
                * scale
            )
        power = (summed / len(channels)) ** 2
        where = slice(start, start + len(block))
        if settings.map_method == "das":
            out[where] = power.max(axis=1)
        else:
            out[where] = np.trapezoid(power, gate, axis=1)

    image = out.reshape(xx.shape)
    if not np.isfinite(image).all() or float(image.max()) <= 0.0:
        return _zero_map_result(
            cfg, settings, effective_receive_model, (perf_counter() - started) * 1000.0
        )

    iz, ix = np.unravel_index(np.argmax(image), image.shape)
    peak = np.array([x[ix], z[iz]], dtype=np.float64)
    truth = np.array([[s.x_m, s.z_m] for s in cfg.sources], dtype=np.float64)
    loc_error = float(np.min(np.linalg.norm(truth - peak, axis=1)))
    summary = {
        "band": settings.map_band,
        "method": settings.map_method,
        "grid_n": cfg.grid_n,
        "x_min_m": float(x[0]),
        "x_max_m": float(x[-1]),
        "z_min_m": float(z[0]),
        "z_max_m": float(z[-1]),
        "peak_x_m": float(peak[0]),
        "peak_z_m": float(peak[1]),
        "localization_error_m": loc_error,
        "map_peak_linear": float(image[iz, ix]),
        "receive_model": effective_receive_model,
        "runtime_ms": float((perf_counter() - started) * 1000.0),
        "warnings": [],
    }
    return image, summary


def _decimate_spectrum(freqs: np.ndarray, mean_psd: np.ndarray, max_bins: int = 512) -> dict:
    n_bins = len(freqs)
    if n_bins <= max_bins:
        dec_freq = [float(v) for v in freqs]
        dec_psd = [float(v) for v in mean_psd]
    else:
        stride = int(np.ceil(n_bins / max_bins))
        dec_freq = []
        dec_psd = []
        for start in range(0, n_bins, stride):
            block_psd = mean_psd[start : start + stride]
            block_freq = freqs[start : start + stride]
            idx = int(np.argmax(block_psd))
            dec_freq.append(float(block_freq[idx]))
            dec_psd.append(float(block_psd[idx]))
    peak_psd = float(np.max(mean_psd)) if n_bins > 0 else 0.0
    if peak_psd > 0.0 and np.isfinite(peak_psd):
        psd_db = [
            float(max(-120.0, 10.0 * np.log10(max(v / peak_psd, 1e-12)))) for v in dec_psd
        ]
    else:
        psd_db = [-120.0] * len(dec_psd)
    return {
        "frequency_hz": dec_freq,
        "psd_db": psd_db,
        "psd_linear_peak": dec_psd,
    }


def _compute_psd(rf: np.ndarray, channels: list[int], fs: float, window_name: str):
    rf_active = rf[:, channels]
    rf_centered = rf_active - np.mean(rf_active, axis=0, keepdims=True)
    n_samples = rf_centered.shape[0]
    w = get_window(window_name, n_samples, fftbins=True)
    freqs = np.fft.rfftfreq(n_samples, d=1.0 / fs)
    df = fs / n_samples
    w_sum_sq = max(float(np.sum(w**2)), 1e-30)
    scale = 1.0 / (fs * w_sum_sq)
    psd = (np.abs(np.fft.rfft(rf_centered * w[:, None], axis=0)) ** 2) * scale
    if n_samples % 2 == 0:
        if psd.shape[0] > 2:
            psd[1:-1] *= 2.0
    elif psd.shape[0] > 1:
        psd[1:] *= 2.0
    mean_psd = psd.mean(axis=1)
    return freqs, df, mean_psd


def reconstruct_spectral_map(project, run_id: str, settings: SpectralSettings | None = None):
    settings = settings or SpectralSettings()
    _, cfg, rf, channels, analysis_opts, medium = _load_run_rf(project, run_id, settings.signal)
    n_samples = rf.shape[0]
    fs = float(cfg.sampling_hz)
    freqs = np.fft.rfftfreq(n_samples, d=1.0 / fs)
    df = fs / n_samples
    _, _, specs, _ = _build_band_specs(freqs, fs, cfg, settings)
    return _compute_spectral_map(
        cfg, rf, channels, analysis_opts, medium, settings, freqs, df, specs
    )


def analyze_run_spectral(project, run_id: str, settings: SpectralSettings | None = None) -> dict:
    settings = settings or SpectralSettings()
    _, cfg, rf, channels, analysis_opts, medium = _load_run_rf(project, run_id, settings.signal)
    fs = float(cfg.sampling_hz)
    freqs, df, mean_psd = _compute_psd(rf, channels, fs, settings.window)
    f0, nyquist, specs, warnings_list = _build_band_specs(freqs, fs, cfg, settings)

    ac_mask = freqs > 0.0
    total_power = float(np.sum(mean_psd[ac_mask]) * df) if np.any(ac_mask) else 0.0
    if not np.isfinite(total_power) or total_power <= 0.0:
        total_power = 0.0
        warnings_list.append("Active RF channels contain zero nonzero AC signal energy.")

    band_powers: dict[str, float] = {}
    band_summaries: list[dict] = []
    for band_name, spec in specs.items():
        mask = spec["mask"]
        power = float(np.sum(mean_psd[mask]) * df) if np.any(mask) else 0.0
        if not np.isfinite(power) or power < 0.0:
            power = 0.0
        band_powers[band_name] = power
        share_pct = float(100.0 * power / total_power) if total_power > 0.0 else 0.0
        band_summaries.append(
            {
                "band": band_name,
                "label": BAND_LABELS[band_name],
                "intervals_hz": spec["intervals"],
                "bin_count": int(np.sum(mask)),
                "power": power,
                "share_pct": share_pct,
                "relative_db": _safe_ratio_db(power, total_power),
                "nyquist_valid": bool(spec["nyquist_valid"]),
                "resolved_orders": list(spec["resolved_orders"]),
                "aliased_orders": list(spec["aliased_orders"]),
            }
        )

    p_fund = band_powers["fundamental"]
    p_harm = band_powers["harmonic"]
    p_ultra = band_powers["ultraharmonic"]
    p_sub = band_powers["subharmonic"]
    p_bb = band_powers["broadband"]

    indices = {
        "fundamental_to_broadband_db": _safe_ratio_db(p_fund, p_bb),
        "harmonic_to_fundamental_db": _safe_ratio_db(p_harm, p_fund),
        "ultraharmonic_to_fundamental_db": _safe_ratio_db(p_ultra, p_fund),
        "subharmonic_to_fundamental_db": _safe_ratio_db(p_sub, p_fund),
        "broadband_to_total_pct": float(100.0 * p_bb / total_power) if total_power > 0.0 else 0.0,
    }

    if total_power > 0.0 and np.any(ac_mask):
        ac_indices = np.flatnonzero(ac_mask)
        peak_idx = int(ac_indices[int(np.argmax(mean_psd[ac_indices]))])
        peak_frequency_hz: float | None = float(freqs[peak_idx])
    else:
        peak_frequency_hz = None

    peak_psd = float(np.max(mean_psd)) if len(mean_psd) > 0 else 0.0
    bb_mask = specs["broadband"]["mask"]
    if peak_psd > 0.0 and np.isfinite(peak_psd) and np.any(bb_mask):
        med_bb = float(np.median(mean_psd[bb_mask]))
        noise_floor_psd_db: float | None = float(
            max(-120.0, min(0.0, 10.0 * np.log10(max(med_bb / peak_psd, 1e-12))))
        )
    else:
        noise_floor_psd_db = None

    _, map_summary = _compute_spectral_map(
        cfg, rf, channels, analysis_opts, medium, settings, freqs, df, specs
    )
    all_warnings = list(dict.fromkeys([*warnings_list, *map_summary["warnings"]]))
    map_summary["warnings"] = list(dict.fromkeys(map_summary["warnings"]))

    return {
        **IDENTITY,
        "run_id": run_id,
        "signal": settings.signal,
        "settings": settings.model_dump(),
        "descriptive_note": DESCRIPTIVE_NOTE,
        "sampling_hz": fs,
        "nyquist_hz": float(nyquist),
        "fundamental_hz": float(f0),
        "frequency_resolution_hz": float(df),
        "active_channels": len(channels),
        "total_power": float(total_power),
        "peak_frequency_hz": peak_frequency_hz,
        "noise_floor_psd_db": noise_floor_psd_db,
        "indices": indices,
        "bands": band_summaries,
        "spectrum": _decimate_spectrum(freqs, mean_psd),
        "map_summary": map_summary,
        "warnings": all_warnings,
    }


def spectral_csv(report: dict) -> str:
    stream = io.StringIO(newline="")
    fields = [
        "run_id",
        "spectral_id",
        "spectral_version",
        "signal",
        "window",
        "fundamental_hz",
        "bandwidth_hz",
        "sampling_hz",
        "nyquist_hz",
        "frequency_resolution_hz",
        "active_channels",
        "band",
        "label",
        "intervals_hz",
        "bin_count",
        "power",
        "share_pct",
        "relative_db",
        "nyquist_valid",
        "resolved_orders",
        "aliased_orders",
        "total_power",
        "peak_frequency_hz",
        "noise_floor_psd_db",
        "fundamental_to_broadband_db",
        "harmonic_to_fundamental_db",
        "ultraharmonic_to_fundamental_db",
        "subharmonic_to_fundamental_db",
        "broadband_to_total_pct",
        "map_band",
        "map_method",
        "map_peak_x_m",
        "map_peak_z_m",
        "map_localization_error_m",
        "map_peak_linear",
        "warnings",
        "descriptive_note",
    ]
    writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
    writer.writeheader()
    settings = report["settings"]
    indices = report["indices"]
    map_summary = report["map_summary"]
    shared = {
        "run_id": report["run_id"],
        "spectral_id": report["id"],
        "spectral_version": report["version"],
        "signal": report["signal"],
        "window": settings["window"],
        "fundamental_hz": report["fundamental_hz"],
        "bandwidth_hz": settings["bandwidth_hz"],
        "sampling_hz": report["sampling_hz"],
        "nyquist_hz": report["nyquist_hz"],
        "frequency_resolution_hz": report["frequency_resolution_hz"],
        "active_channels": report["active_channels"],
        "total_power": report["total_power"],
        "peak_frequency_hz": report["peak_frequency_hz"],
        "noise_floor_psd_db": report["noise_floor_psd_db"],
        "fundamental_to_broadband_db": indices["fundamental_to_broadband_db"],
        "harmonic_to_fundamental_db": indices["harmonic_to_fundamental_db"],
        "ultraharmonic_to_fundamental_db": indices["ultraharmonic_to_fundamental_db"],
        "subharmonic_to_fundamental_db": indices["subharmonic_to_fundamental_db"],
        "broadband_to_total_pct": indices["broadband_to_total_pct"],
        "map_band": map_summary["band"],
        "map_method": map_summary["method"],
        "map_peak_x_m": map_summary["peak_x_m"],
        "map_peak_z_m": map_summary["peak_z_m"],
        "map_localization_error_m": map_summary["localization_error_m"],
        "map_peak_linear": map_summary["map_peak_linear"],
        "warnings": "; ".join(report["warnings"]),
        "descriptive_note": report["descriptive_note"],
    }
    for band in report["bands"]:
        writer.writerow(
            {
                **shared,
                "band": band["band"],
                "label": band["label"],
                "intervals_hz": json.dumps(band["intervals_hz"], allow_nan=False),
                "bin_count": band["bin_count"],
                "power": band["power"],
                "share_pct": band["share_pct"],
                "relative_db": band["relative_db"],
                "nyquist_valid": band["nyquist_valid"],
                "resolved_orders": json.dumps(band["resolved_orders"], allow_nan=False),
                "aliased_orders": json.dumps(band["aliased_orders"], allow_nan=False),
            }
        )
    return stream.getvalue()
