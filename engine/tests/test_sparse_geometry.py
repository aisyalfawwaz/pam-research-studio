from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pamstudio.benchmark import BenchmarkSettings, benchmark_run
from pamstudio.cli import demo
from pamstudio.exporting import export_bundle, import_bundle
from pamstudio.geometry import receivers
from pamstudio.methods import ReconstructionOptions
from pamstudio.models import Config, ReceiveArray, Source
from pamstudio.peaks import PeakSettings
from pamstudio.physics import simulate
from pamstudio.reconstruction import reconstruct
from pamstudio.server import create_app
from pamstudio.sparse import nonnegative_l1
from pamstudio.storage import Project
from pydantic import ValidationError


def test_curved_and_custom_elements_keep_geometry_and_channel_order():
    for sign, shape in ((1, "concave"), (-1, "convex")):
        probe = ReceiveArray(elements=9, pitch_m=0.001, shape=shape, radius_m=0.01)
        cfg = Config(channels=9, arrays=[probe])
        x, _, z = receivers(cfg).T
        assert (z[[0, -1]] * sign > 0).all()
        np.testing.assert_allclose(np.hypot(x, z - sign * 0.01), 0.01)
        np.testing.assert_allclose(np.diff(np.arctan2(x, 0.01 - sign * z)), 0.1)
    local = [(0.001, 0), (-0.002, 0.003), (0.004, 0), (0, -0.001)]
    custom = ReceiveArray(
        elements=len(local),
        shape="custom",
        element_xz_m=local,
        angle_deg=90,
        x_m=0.002,
        z_m=0.003,
    )
    cfg = Config(channels=4, arrays=[custom], snr_db=None, spreading=False)
    expected = np.array([[0.002 - z, 0, 0.003 + x] for x, z in local])
    np.testing.assert_allclose(receivers(cfg), expected, atol=1e-12)
    peaks = np.argmax(simulate(cfg), axis=0)
    arrivals = np.linalg.norm(expected - [0, 0, cfg.sources[0].z_m], axis=1) / cfg.sound_speed_m_s
    np.testing.assert_allclose(
        peaks / cfg.sampling_hz, cfg.sources[0].emission_s + arrivals, atol=1 / cfg.sampling_hz
    )
    assert "shape" not in ReceiveArray().model_dump()
    with pytest.raises(ValidationError, match="180°"):
        ReceiveArray(elements=32, pitch_m=0.001, shape="concave", radius_m=0.001)
    with pytest.raises(ValidationError, match="distinct|overlap|duplicate"):
        Config(channels=4, arrays=[custom.model_copy(update={"element_xz_m": [(0, 0)] * 4})])


def test_projected_fista_recovers_exact_orthogonal_nonnegative_lasso():
    target = np.array([1, 0.3, -0.5, 0.001])
    power, diagnostics = nonnegative_l1(
        np.eye(len(target)), target, 0.1, 40, lambda: None, lambda value: None
    )
    np.testing.assert_allclose(power, [0.9, 0.2, 0, 0])
    assert diagnostics["normalized_kkt_residual"] < 1e-8


def test_sparse_curved_two_emitters_and_reproducible_bundle(tmp_path):
    cfg = Config(
        channels=48,
        arrays=[ReceiveArray(elements=48, pitch_m=0.00045, shape="concave", radius_m=0.03)],
        sources=[
            Source(x_m=-0.004, z_m=0.022, emission_s=12e-6),
            Source(x_m=0.005, z_m=0.028, emission_s=90e-6, amplitude=0.9),
        ],
        grid_n=25,
        grid_x_min_m=-0.012,
        grid_x_max_m=0.012,
        grid_z_min_m=0.014,
        grid_z_max_m=0.038,
        snr_db=None,
        gate_end_s=24e-6,
        gate_stride=2,
    )
    options = ReconstructionOptions(methods=["sparse"], sparse_iterations=150)
    project, run_id, result = demo(tmp_path / "source", cfg, options)
    image = result.maps["sparse"]
    for source in cfg.sources:
        zx = (np.argmin(abs(result.z - source.z_m)), np.argmin(abs(result.x - source.x_m)))
        vicinity = image[zx[0] - 1 : zx[0] + 2, zx[1] - 1 : zx[1] + 2]
        assert vicinity.max() >= 0.35 * image.max()
    assert result.diagnostics["sparse"]["pair_count"] == 256
    assert result.diagnostics["sparse"]["relative_residual"] < 0.7
    report = benchmark_run(
        project,
        run_id,
        BenchmarkSettings(
            peaks=PeakSettings(
                threshold_db=-12,
                min_separation_m=0.002,
                match_tolerance_m=0.002,
            )
        ),
    )["methods"]["sparse"]
    assert report["matched_sources"] == 2
    assert report["matched_rmse_m"] < 0.002
    other_truth = cfg.model_copy(update={"sources": [Source(x_m=0.010, z_m=0.033)]})
    again = reconstruct(project.read_rf(run_id), other_truth, options=options)
    np.testing.assert_array_equal(image, again.maps["sparse"])
    bundle = export_bundle(project, run_id, tmp_path / "sparse.zip", True)
    assert "080716542" in (Path(bundle["folder_path"]) / "references.bib").read_text()
    imported = Project(tmp_path / "restored", create=True)
    record = import_bundle(imported, bundle["zip_path"])
    assert record["config"]["arrays"][0]["shape"] == "concave"
    assert record["methods"]["sparse"]["status"] == "experimental"
    np.testing.assert_allclose(imported.array(record["id"], "sparse"), image)
    with TestClient(create_app("sparse-test-token")) as client:
        client.headers["Authorization"] = "Bearer sparse-test-token"
        assert client.post(
            "/project", json={"path": str(imported.path), "create": False}
        ).is_success
        assert client.get(f"/runs/{record['id']}/arrays/sparse").is_success
