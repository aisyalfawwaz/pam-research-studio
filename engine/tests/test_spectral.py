import csv
import io
import json
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pamstudio.cli import demo
from pamstudio.geometry import receivers
from pamstudio.models import Config, Source
from pamstudio.reconstruction import fwhm
from pamstudio.server import create_app
from pamstudio.spectral import (
    DESCRIPTIVE_NOTE,
    IDENTITY,
    SpectralSettings,
    analyze_run_spectral,
    reconstruct_spectral_map,
    spectral_csv,
)
from pamstudio.storage import Project, digest


def _create_simulated_run(tmp_path: Path, cfg: Config, rf: np.ndarray, name: str = "proj"):
    project = Project(tmp_path / name, create=True)
    run_id = project.begin(cfg)
    project.save_rf(run_id, rf, cfg, {"id": "synthetic-test", "adapter_version": "1.0.0"})
    project.finish(run_id, "simulated")
    return project, run_id


def test_spectral_separation_and_parseval_indices(tmp_path):
    cfg = Config(
        channels=16,
        sampling_hz=20e6,
        samples=4096,
        frequency_hz=1e6,
        grid_n=17,
        snr_db=None,
    )
    t = cfg.capture_t0_s + np.arange(cfg.samples) / cfg.sampling_hz
    rng = np.random.default_rng(123)
    # Multi-tone emission: f0=1 MHz (amp 2.0), 1.5*f0 (amp 0.4), 2*f0 (amp 0.8), 0.5*f0 (amp 0.2) + weak broadband noise
    tone = (
        2.0 * np.sin(2 * np.pi * 1.0e6 * t)
        + 0.8 * np.sin(2 * np.pi * 2.0e6 * t)
        + 0.4 * np.sin(2 * np.pi * 1.5e6 * t)
        + 0.2 * np.sin(2 * np.pi * 0.5e6 * t)
    )
    rf = np.repeat(tone[:, None], cfg.channels, axis=1) + rng.normal(
        0.0, 0.02, size=(cfg.samples, cfg.channels)
    )
    project, run_id = _create_simulated_run(tmp_path, cfg, rf, "spectral-sep")
    before = digest(project.file(run_id))

    settings = SpectralSettings(bandwidth_hz=100_000.0, max_harmonic=4, window="hann")
    report = analyze_run_spectral(project, run_id, settings)

    assert digest(project.file(run_id)) == before
    assert report["id"] == IDENTITY["id"]
    assert report["version"] == IDENTITY["version"]
    assert report["descriptive_note"] == DESCRIPTIVE_NOTE
    assert report["peak_frequency_hz"] == pytest.approx(1.0e6, abs=10_000.0)
    assert len(report["spectrum"]["frequency_hz"]) <= 512
    assert len(report["spectrum"]["psd_db"]) == len(report["spectrum"]["frequency_hz"])
    assert len(report["spectrum"]["psd_linear_peak"]) == len(report["spectrum"]["frequency_hz"])

    bands = {b["band"]: b for b in report["bands"]}
    assert set(bands) == {
        "fullband",
        "subharmonic",
        "fundamental",
        "harmonic",
        "ultraharmonic",
        "broadband",
    }
    # Expected power ratios: (0.8/2.0)^2 -> -7.96 dB, (0.4/2.0)^2 -> -13.98 dB, (0.2/2.0)^2 -> -20.0 dB
    idx = report["indices"]
    assert idx["harmonic_to_fundamental_db"] == pytest.approx(20 * np.log10(0.8 / 2.0), abs=0.3)
    assert idx["ultraharmonic_to_fundamental_db"] == pytest.approx(20 * np.log10(0.4 / 2.0), abs=0.3)
    assert idx["subharmonic_to_fundamental_db"] == pytest.approx(20 * np.log10(0.2 / 2.0), abs=0.3)
    assert idx["fundamental_to_broadband_db"] > 20.0
    assert 0.0 <= idx["broadband_to_total_pct"] < 2.0
    assert bands["fundamental"]["share_pct"] > 75.0
    json.dumps(report, allow_nan=False)


def test_two_source_band_selective_spatial_localization(tmp_path):
    s_low = Source(x_m=-0.005, z_m=0.025, emission_s=8e-6, amplitude=1.0)
    s_high = Source(x_m=0.005, z_m=0.035, emission_s=8e-6, amplitude=1.0)
    cfg = Config(
        channels=64,
        pitch_m=0.0003,
        sampling_hz=20e6,
        samples=4096,
        frequency_hz=1.0e6,
        duration_s=6e-6,
        sources=[s_low, s_high],
        grid_x_min_m=-0.012,
        grid_x_max_m=0.012,
        grid_z_min_m=0.015,
        grid_z_max_m=0.045,
        grid_n=49,
        gate_start_s=4e-6,
        gate_end_s=12e-6,
        gate_stride=2,
        snr_db=None,
    )
    positions = receivers(cfg)
    time = cfg.capture_t0_s + np.arange(cfg.samples) / cfg.sampling_hz
    count = int(round(cfg.duration_s * cfg.sampling_hz)) + 1
    local = np.linspace(-cfg.duration_s / 2, cfg.duration_s / 2, count)
    env = np.exp(-0.5 * (local / (cfg.duration_s / 5)) ** 2)
    wave_low = np.cos(2 * np.pi * 1.0e6 * local) * env
    wave_high = np.cos(2 * np.pi * 3.2e6 * local) * env
    wave_low[[0, -1]] = 0.0
    wave_high[[0, -1]] = 0.0

    rf = np.zeros((cfg.samples, cfg.channels), dtype=np.float64)
    d_low = np.linalg.norm(positions - [s_low.x_m, 0.0, s_low.z_m], axis=1)
    d_high = np.linalg.norm(positions - [s_high.x_m, 0.0, s_high.z_m], axis=1)
    for ch in range(cfg.channels):
        rf[:, ch] += np.interp(
            time - d_low[ch] / cfg.sound_speed_m_s, local + s_low.emission_s, wave_low, left=0, right=0
        )
        rf[:, ch] += np.interp(
            time - d_high[ch] / cfg.sound_speed_m_s,
            local + s_high.emission_s,
            wave_high,
            left=0,
            right=0,
        )

    project, run_id = _create_simulated_run(tmp_path, cfg, rf, "two-source")

    for method in ("tea", "das"):
        img_low, sum_low = reconstruct_spectral_map(
            project,
            run_id,
            SpectralSettings(map_band="fundamental", map_method=method, bandwidth_hz=150_000.0),
        )
        assert img_low.shape == (49, 49)
        assert sum_low["peak_x_m"] == pytest.approx(s_low.x_m, abs=0.001)
        assert sum_low["peak_z_m"] == pytest.approx(s_low.z_m, abs=0.0015)

        img_high, sum_high = reconstruct_spectral_map(
            project,
            run_id,
            SpectralSettings(
                map_band="custom",
                map_method=method,
                custom_low_hz=2.9e6,
                custom_high_hz=3.5e6,
            ),
        )
        assert img_high.shape == (49, 49)
        assert sum_high["peak_x_m"] == pytest.approx(s_high.x_m, abs=0.001)
        assert sum_high["peak_z_m"] == pytest.approx(s_high.z_m, abs=0.0015)

    img_bb, sum_bb = reconstruct_spectral_map(
        project,
        run_id,
        SpectralSettings(
            map_band="broadband",
            map_method="tea",
            max_harmonic=2,
            broadband_low_hz=2.6e6,
            broadband_high_hz=4.0e6,
        ),
    )
    assert img_bb.shape == (49, 49)
    assert sum_bb["peak_x_m"] == pytest.approx(s_high.x_m, abs=0.001)
    assert sum_bb["peak_z_m"] == pytest.approx(s_high.z_m, abs=0.0015)

    with pytest.raises(ValueError, match="conditioned RF"):
        analyze_run_spectral(project, run_id, SpectralSettings(signal="processed"))


def test_nyquist_aliasing_overlap_empty_broadband_and_zero_rf(tmp_path):
    # Nyquist = 5 MHz; f0 = 3.5 MHz -> harmonics 2..5 (7..17.5 MHz) all aliased
    cfg = Config(
        channels=8,
        sampling_hz=10e6,
        samples=1024,
        frequency_hz=1.0e6,
        grid_n=17,
        gate_start_s=4e-6,
        gate_end_s=12e-6,
        gate_stride=2,
        snr_db=None,
    )
    t = cfg.capture_t0_s + np.arange(cfg.samples) / cfg.sampling_hz
    rf = np.repeat(np.sin(2 * np.pi * 3.5e6 * t)[:, None], cfg.channels, axis=1)
    project, run_id = _create_simulated_run(tmp_path, cfg, rf, "nyquist-edge")

    report = analyze_run_spectral(
        project,
        run_id,
        SpectralSettings(
            fundamental_hz=3.5e6,
            bandwidth_hz=1_000_000.0,  # 2*bw >= 0.5*f0 -> overlap warning
            max_harmonic=4,
            broadband_low_hz=3.0e6,
            broadband_high_hz=4.0e6,  # completely covered by fundamental [2.5, 4.5] MHz -> empty broadband
            custom_low_hz=4.5e6,
            custom_high_hz=6.0e6,  # exceeds Nyquist -> warning + clip
        ),
    )
    bands = {b["band"]: b for b in report["bands"]}
    assert bands["harmonic"]["resolved_orders"] == []
    assert bands["harmonic"]["aliased_orders"] == [2, 3, 4]
    assert bands["harmonic"]["nyquist_valid"] is False
    assert bands["broadband"]["bin_count"] == 0
    assert report["indices"]["fundamental_to_broadband_db"] is None
    assert report["noise_floor_psd_db"] is None
    assert any("overlap" in w.lower() for w in report["warnings"])
    assert any("nyquist" in w.lower() for w in report["warnings"])
    assert any("broadband" in w.lower() for w in report["warnings"])
    json.dumps(report, allow_nan=False)

    with pytest.raises(ValueError, match="Nyquist"):
        analyze_run_spectral(
            project,
            run_id,
            SpectralSettings(map_band="custom", custom_low_hz=5.0e6, custom_high_hz=6.0e6),
        )

    # All-zero RF handling + HDF5 immutability
    zero_project, zero_id = _create_simulated_run(
        tmp_path, cfg, np.zeros((cfg.samples, cfg.channels), dtype=np.float64), "zero-rf"
    )
    before = digest(zero_project.file(zero_id))
    zero_report = analyze_run_spectral(zero_project, zero_id, SpectralSettings())
    zero_map, zero_summary = reconstruct_spectral_map(zero_project, zero_id, SpectralSettings())
    assert digest(zero_project.file(zero_id)) == before
    assert zero_map.shape == (cfg.grid_n, cfg.grid_n)
    assert np.all(zero_map == 0.0)
    assert zero_summary["peak_x_m"] is None
    assert zero_summary["peak_z_m"] is None
    assert zero_summary["localization_error_m"] is None
    assert zero_summary["map_peak_linear"] == 0.0
    assert zero_report["total_power"] == 0.0
    assert zero_report["peak_frequency_hz"] is None
    assert zero_report["indices"]["fundamental_to_broadband_db"] is None
    assert any("zero" in w.lower() for w in zero_report["warnings"])
    json.dumps(zero_report, allow_nan=False)


def test_fwhm_flat_plateau_divide_by_zero_guard():
    axis = np.linspace(-0.01, 0.01, 9)
    # Floating-point underflow makes profile[low+1] - profile[low] < 1e-30 at half-power crossing
    tiny_profile = np.array([0.0, 0.5e-35, 1.0e-35, 2.0e-35, 1.0e-35, 0.5e-35, 0.0, 0.0, 0.0])
    assert fwhm(axis, tiny_profile, 3) is None


def test_spectral_api_export_and_security_hardening(tmp_path):
    project, run_id, _ = demo(tmp_path / "demo", Config(grid_n=17))
    before = digest(project.file(run_id))

    token = "s" * 32
    with TestClient(create_app(token)) as client:
        headers = {"Authorization": f"Bearer {token}"}
        assert client.post("/project", headers=headers, json={"path": str(project.path)}).status_code == 200

        # Auth and origin checks
        assert client.post(f"/runs/{run_id}/spectral", json={}).status_code == 401
        assert (
            client.post(
                f"/runs/{run_id}/spectral",
                headers={**headers, "Origin": "https://evil.invalid"},
                json={},
            ).status_code
            == 403
        )

        # Malformed Content-Length and chunked oversize body rejection
        assert (
            client.post(
                f"/runs/{run_id}/spectral",
                headers={**headers, "Content-Length": "invalid"},
                content=b"{}",
            ).status_code
            == 400
        )
        assert (
            client.post(
                f"/runs/{run_id}/spectral",
                headers={**headers, "Content-Length": "-10"},
                content=b"{}",
            ).status_code
            == 400
        )

        def chunked_oversize():
            for _ in range(70):
                yield b"a" * 1024

        assert (
            client.post(f"/runs/{run_id}/spectral", headers=headers, content=chunked_oversize()).status_code
            == 413
        )

        # Validation error on invalid settings
        assert (
            client.post(
                f"/runs/{run_id}/spectral",
                headers=headers,
                json={"map_band": "custom"},
            ).status_code
            == 422
        )

        # Valid spectral report
        resp = client.post(f"/runs/{run_id}/spectral", headers=headers, json={})
        assert resp.status_code == 200, resp.text
        report = resp.json()
        assert report["run_id"] == run_id
        assert report["map_summary"]["grid_n"] == 17

        # Binary spectral map
        map_resp = client.post(
            f"/runs/{run_id}/spectral-map",
            headers=headers,
            json={"map_band": "fundamental", "map_method": "das"},
        )
        assert map_resp.status_code == 200
        assert map_resp.headers["X-Array-Dtype"] == "float32-le"
        assert json.loads(map_resp.headers["X-Array-Shape"]) == [17, 17]
        assert len(map_resp.content) == 17 * 17 * 4

        # Spectral export CSV and JSON
        csv_path = tmp_path / "spectral.csv"
        json_path = tmp_path / "spectral.json"
        assert (
            client.post(
                f"/runs/{run_id}/spectral-export",
                headers=headers,
                json={"path": str(csv_path), "format": "csv", "settings": {}},
            ).status_code
            == 200
        )
        assert b"\r\r\n" not in csv_path.read_bytes()
        rows = list(csv.DictReader(io.StringIO(csv_path.read_text(encoding="utf-8"))))
        assert len(rows) == 6
        assert rows[0]["descriptive_note"] == DESCRIPTIVE_NOTE
        assert (
            client.post(
                f"/runs/{run_id}/spectral-export",
                headers=headers,
                json={"path": str(json_path), "format": "json", "settings": {}},
            ).status_code
            == 200
        )
        assert json.loads(json_path.read_text(encoding="utf-8"))["run_id"] == run_id
        assert (
            client.post(
                f"/runs/{run_id}/spectral-export",
                headers=headers,
                json={"path": str(tmp_path / "wrong.txt"), "format": "csv", "settings": {}},
            ).status_code
            == 400
        )

        # Atomic RF export
        rf_csv = tmp_path / "trace.csv"
        rf_h5 = tmp_path / "full.h5"
        assert (
            client.post(
                f"/runs/{run_id}/rf-export?channel=0&signal=raw",
                headers=headers,
                json={"path": str(rf_csv), "include_raw": True},
            ).status_code
            == 200
        )
        assert rf_csv.is_file()
        assert (
            client.post(
                f"/runs/{run_id}/rf-export?channel=0&signal=raw",
                headers=headers,
                json={"path": str(rf_h5), "include_raw": True},
            ).status_code
            == 200
        )
        assert rf_h5.is_file()
        assert not list(tmp_path.glob("*.tmp"))

        # Direct CSV helper check
        assert "fundamental" in spectral_csv(report)

    assert digest(project.file(run_id)) == before
