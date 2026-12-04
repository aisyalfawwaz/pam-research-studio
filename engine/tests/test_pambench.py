import hashlib
import json
from pathlib import Path

import h5py
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pamstudio.methods import ReconstructionOptions
from pamstudio.pambench_validation import (
    PAMBenchImportRequest,
    PAMBenchRunRequest,
    import_pambench_case,
    inspect_pambench_path,
    pambench_csv,
    run_pambench_validation,
)
from pamstudio.reconstruction import reconstruct
from pamstudio.server import create_app
from pamstudio.spectral import SpectralSettings, analyze_run_spectral
from pamstudio.storage import Project


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _build_synthetic_pambench_suite(root: Path, *, include_ref_csv: bool = True) -> Path:
    suite_dir = root / "data" / "synthetic_smoke"
    rf_dir = suite_dir / "rf"
    gt_dir = suite_dir / "gt_hidden"
    rf_dir.mkdir(parents=True)
    gt_dir.mkdir(parents=True)

    fs = 12_000_000.0
    n_ch = 32
    n_samp = 576
    t0 = 2.0e-5
    c_nom = 1500.0
    pitch = 0.0005

    elem_pos = np.zeros((n_ch, 3), dtype=np.float64)
    elem_pos[:, 0] = (np.arange(n_ch) - (n_ch - 1) / 2.0) * pitch
    elem_ori = np.zeros((n_ch, 3), dtype=np.float64)
    elem_ori[:, 2] = 1.0

    grid_x = np.linspace(-0.012, 0.012, 25)
    grid_z = np.linspace(0.018, 0.042, 25)
    valid_mask = np.ones((len(grid_z), len(grid_x)), dtype=bool)
    time = t0 + np.arange(n_samp, dtype=np.float64) / fs

    def make_case(
        cid: str,
        split: str,
        stratum: str,
        sources: list[tuple[float, float, float]],
        *,
        c_true: float = 1500.0,
        snr_db: float | None = 18.0,
        dropout: int = 0,
    ):
        rng = np.random.default_rng(abs(hash(cid)) % (2**31))
        rf = np.zeros((n_ch, n_samp), dtype=np.float64)
        gt_sources = []
        tx_trig = 2.0e-6
        for sx, sz, amp in sources:
            r_tx = np.hypot(sx, sz)
            onset = tx_trig + r_tx / c_true + 1.5e-5
            tau_local = np.linspace(-1.5e-6, 1.5e-6, int(round(3.0e-6 * fs)) + 1)
            env = np.exp(-0.5 * (tau_local / 0.6e-6) ** 2)
            wave = amp * np.cos(2.0 * np.pi * 1.0e6 * tau_local) * env
            dists = np.linalg.norm(elem_pos - np.array([sx, 0.0, sz]), axis=1)
            for ch in range(n_ch):
                rf[ch] += np.interp(time - dists[ch] / c_true, tau_local + onset, wave, left=0.0, right=0.0)
            gt_sources.append(
                {
                    "x_m": sx,
                    "y_m": 0.0,
                    "z_m": sz,
                    "amplitude": amp,
                    "true_onset_s": onset,
                    "center_freq_hz": 1_000_000.0,
                    "duration_s": 3.0e-6,
                    "phase_rad": 0.0,
                    "reference_energy_v2s": 1e-6,
                    "position_uncertainty_m": 0.0,
                }
            )
        mask = np.ones(n_ch, dtype=bool)
        if dropout > 0:
            mask[:dropout] = False
            rf[:dropout] = 0.0
        if sources and snr_db is not None:
            rms = float(np.sqrt(np.mean(rf**2)))
            rf += rng.normal(0.0, rms * 10.0 ** (-snr_db / 20.0), size=rf.shape)
        elif not sources:
            rf = rng.normal(0.0, 0.05, size=rf.shape)

        h5_path = rf_dir / f"{cid}.h5"
        with h5py.File(h5_path, "w") as h5:
            h5.attrs["schema_version"] = "0.1.0"
            h5.attrs["coordinate_convention"] = "right_handed_xyz_metres_z_depth"
            h5.attrs["sampling_rate_hz"] = fs
            h5.attrs["capture_start_s"] = t0
            h5.attrs["nominal_sound_speed_m_s"] = c_nom
            h5.attrs["usable_band_hz"] = np.array([400_000.0, 2_200_000.0])
            h5.attrs["rf_units"] = "V"
            h5.attrs["gain_v_per_count"] = 1.0
            h5.create_dataset("rf", data=rf.astype(np.float32))
            h5.create_dataset("element_positions_m", data=elem_pos)
            h5.create_dataset("element_orientations", data=elem_ori)
            h5.create_dataset("channel_mask", data=mask)
            h5.create_dataset("grid_x_m", data=grid_x)
            h5.create_dataset("grid_z_m", data=grid_z)
            h5.create_dataset("valid_spatial_mask", data=valid_mask)
            grp = h5.create_group("track_b")
            grp.attrs["tx_trigger_time_s"] = tx_trig
            grp.attrs["tx_origin_m"] = np.array([0.0, 0.0, 0.0])
            grp.attrs["tx_pulse_duration_s"] = 3.0e-6
            grp.attrs["tx_sync_uncertainty_s"] = 2.0e-7
            grp.attrs["tx_regime"] = "short_wavelet"

        (gt_dir / f"{cid}.json").write_text(
            json.dumps(
                {
                    "schema_version": "0.1.0",
                    "condition_id": cid,
                    "stratum": stratum,
                    "generator_family": "synthetic_test",
                    "snr_db": snr_db,
                    "true_sound_speed_m_s": c_true,
                    "noise_sigma": 0.05,
                    "noise_type": "white",
                    "dropout_fraction": dropout / n_ch,
                    "clipped_fraction": 0.0,
                    "separation_axis": "lateral" if len(sources) == 2 else None,
                    "separation_m": abs(sources[1][0] - sources[0][0]) if len(sources) == 2 else None,
                    "amplitude_ratio": 1.0 if len(sources) == 2 else None,
                    "coherent_pair": False,
                    "label_provenance": "exact_synthetic",
                    "sources": gt_sources,
                }
            ),
            encoding="utf-8",
        )
        return {
            "condition_id": cid,
            "split": split,
            "acquisition_group_id": f"grp_{cid}",
            "lab_id": "synthetic_lab",
            "rf_relpath": f"rf/{cid}.h5",
            "rf_sha256": _sha256(h5_path),
            "track_eligibility": ["A", "B"],
            "sampling_rate_hz": fs,
            "n_channels": n_ch,
            "n_samples": n_samp,
            "nominal_sound_speed_m_s": c_nom,
            "usable_band_hz": [400_000.0, 2_200_000.0],
            "rf_units": "V",
            "gain_v_per_count": 1.0,
            "capture_window_s": [t0, t0 + (n_samp - 1) / fs],
            "fov_m": {"x_min": -0.012, "x_max": 0.012, "z_min": 0.018, "z_max": 0.042},
            "track_b_metadata": {
                "tx_trigger_time_s": tx_trig,
                "tx_origin_m": [0.0, 0.0, 0.0],
                "tx_pulse_duration_s": 3.0e-6,
                "tx_sync_uncertainty_s": 2.0e-7,
                "tx_regime": "short_wavelet",
            },
            "calibration_provenance": None,
        }

    acqs = [
        make_case("pb_synth_0000", "dev_val", "single_source", [(0.002, 0.028, 1.0)]),
        make_case("pb_synth_0001", "dev_val", "null_noise", [], snr_db=None),
        make_case("pb_synth_0002", "local_test", "lateral_pair_equal", [(-0.004, 0.030, 1.0), (0.004, 0.030, 1.0)]),
        make_case("pb_synth_0003", "transfer_alt", "transfer_alt", [(0.0, 0.030, 1.0)], c_true=1620.0),
    ]
    (suite_dir / "manifest_public.json").write_text(
        json.dumps(
            {
                "schema_version": "0.1.0",
                "suite_name": "synthetic_smoke",
                "created_utc": "2026-12-03T00:00:00Z",
                "license": "MIT",
                "coordinate_convention": "right_handed_xyz_metres_z_depth",
                "fixture_notes": "Synthetic PAMBench v0.1 validation test fixture",
                "lab_manifest": {
                    "lab_id": "synthetic_lab",
                    "tier": "analytic_synthetic",
                    "hardware_summary": "32-ch linear test array",
                },
                "label_provenance_by_endpoint": {
                    "detection": "exact_synthetic",
                    "localization": "exact_synthetic",
                    "separation": "exact_synthetic",
                    "cloud_extent": "unavailable",
                    "relative_energy": "exact_synthetic",
                    "calibrated_energy": "unavailable",
                },
                "acquisitions": acqs,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    if include_ref_csv:
        res_dir = root / "results" / "synthetic_smoke"
        res_dir.mkdir(parents=True)
        (res_dir / "pilot_summary.csv").write_text(
            "\n".join(
                [
                    "split,method,n_cases,n_failed,ap,froc_0.1,froc_0.5,froc_1.0,recall_at_tau,null_far_at_tau,eucl_err_median_mm,lat_err_median_mm,ax_err_median_mm,fwhm_lat_mm,fwhm_ax_mm",
                    "dev_val,tea_das (A),2,0,1.0,1.0,1.0,1.0,1.0,0.0,0.5,0.2,0.4,1.2,7.5",
                    "local_test,tea_das (A),1,0,1.0,1.0,1.0,1.0,1.0,0.0,0.5,0.2,0.4,1.2,7.5",
                ]
            ),
            encoding="utf-8",
        )
    return suite_dir


def test_pambench_inspect_run_and_security(tmp_path):
    suite_dir = _build_synthetic_pambench_suite(tmp_path)

    # Root discovery (with data/ & reference CSV) + direct suite discovery
    inspected = inspect_pambench_path(str(tmp_path))
    assert len(inspected["suites"]) == 1
    assert inspected["selected"]["suite_name"] == "synthetic_smoke"
    assert inspected["selected"]["has_reference_csv"] is True
    assert inspected["identity"]["status"] == "beta"

    report = run_pambench_validation(
        PAMBenchRunRequest(
            suite_dir=str(suite_dir),
            splits=["dev_val", "local_test", "transfer_alt"],
            methods=["das", "tea", "cf", "atp"],
            max_cases=10,
            match_tolerance_m=0.002,
        )
    )
    assert report["n_cases_evaluated"] == 4
    assert report["verified_checksums"] == 4
    assert len(report["reference_comparison"]) >= 1
    json.dumps(report, allow_nan=False)

    # Single-source accuracy on dev_val and transfer_alt speed mismatch failure mode flagged
    tea_row = next(r for r in report["method_summary"] if r["method"] == "tea")
    assert tea_row["recall"] is not None and tea_row["recall"] >= 0.75
    assert tea_row["null_far"] == 0.0
    assert any(fm["stratum"] == "transfer_alt" for fm in report["failure_modes"])

    csv_text = pambench_csv(report)
    assert "PAM Research Studio" in csv_text
    assert "pb_synth_0000" in csv_text

    # Tampered SHA-256 rejection
    h5_file = suite_dir / "rf" / "pb_synth_0000.h5"
    h5_file.write_bytes(h5_file.read_bytes() + b"\x00")
    with pytest.raises(ValueError, match="SHA-256 mismatch"):
        run_pambench_validation(PAMBenchRunRequest(suite_dir=str(suite_dir), verify_checksums=True))

    # Path traversal protection
    manifest_path = suite_dir / "manifest_public.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["acquisitions"][0]["rf_relpath"] = "../../outside.h5"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError, match="Unsafe rf_relpath"):
        run_pambench_validation(PAMBenchRunRequest(suite_dir=str(suite_dir), verify_checksums=False))


def test_pambench_case_import_and_server_endpoints(tmp_path):
    suite_dir = _build_synthetic_pambench_suite(tmp_path)
    proj_dir = tmp_path / "studio_proj"
    project = Project(proj_dir, "PAMBench Import Test", create=True)

    run = import_pambench_case(
        project,
        PAMBenchImportRequest(suite_dir=str(suite_dir), condition_id="pb_synth_0000"),
    )
    assert run["status"] == "simulated"
    assert run["config"]["channels"] == 32
    assert run["config"]["samples"] == 576

    # Imported RF must reconstruct & run spectral analysis cleanly
    from pamstudio.models import Config

    cfg = Config.model_validate(run["config"])
    rf = project.read_rf(run["id"])
    rec = reconstruct(rf, cfg, options=ReconstructionOptions(methods=["das", "tea"]))
    assert rec.metrics["tea"]["localization_error_m"] < 0.002
    spec = analyze_run_spectral(project, run["id"], SpectralSettings())
    assert spec["peak_frequency_hz"] is not None

    # Authenticated FastAPI endpoints
    token = "b" * 48
    client = TestClient(create_app(token))
    headers = {"Authorization": f"Bearer {token}"}
    assert client.post("/project", json={"path": str(proj_dir), "create": False}, headers=headers).status_code == 200
    assert client.post("/pambench/inspect", json={"path": str(tmp_path)}, headers=headers).status_code == 200
    res = client.post(
        "/pambench/run",
        json={"suite_dir": str(suite_dir), "methods": ["das", "tea", "rcb"], "max_cases": 4},
        headers=headers,
    )
    assert res.status_code == 200
    assert res.json()["n_cases_evaluated"] == 4

    out_csv = tmp_path / "pambench.csv"
    exp = client.post(
        "/pambench/export",
        json={
            "path": str(out_csv),
            "format": "csv",
            "request": {"suite_dir": str(suite_dir), "methods": ["das", "tea"]},
        },
        headers=headers,
    )
    assert exp.status_code == 200
    assert out_csv.is_file() and out_csv.stat().st_size > 100
