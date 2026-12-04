import { describe, expect, it } from "vitest";
import demo from "./contracts/demo.json";
import { configSchema } from "./contracts";
import type { Config } from "./contracts";
import {
  arrayList,
  arrayOrientationVectors,
  receiverPositions,
} from "../apps/desktop/src/arrayGeometry";
import {
  RIG_PRESET_LABELS,
  applyRoiBoxMm,
  buildArrayRigPreset,
  computeAcousticArrayPhysics,
  createRoiFromCorners,
  fitRoiToSources,
  getRoiBoxMm,
  measureAcousticSegment,
  moveRoiBox,
  placeArrayAt,
  placeSourceAt,
  resizeArrayPitchFromHalfSpan,
  resizeRoiByHandle,
} from "../apps/desktop/src/sceneGeometry";
import type { RigPresetId } from "../apps/desktop/src/sceneGeometry";

const baseConfig = () => configSchema.parse(demo) as Config;

describe("CAD Scene ROI, placement, aperture resize and acoustic measurement", () => {
  it("resizes ROI cleanly from corners and edges with schema-valid bounds", () => {
    const cfg = baseConfig();
    const start = getRoiBoxMm(cfg); // [-12, 12] x [15, 45]
    const expanded = resizeRoiByHandle(start, "se", 20, 60, 1);
    expect(expanded).toEqual({ x0: -12, x1: 20, z0: 15, z1: 60 });

    // Prevent inverting ROI past minimum 2 mm span
    const clampedMin = resizeRoiByHandle(start, "nw", 50, 90, 0);
    expect(clampedMin.x1 - clampedMin.x0).toBe(2);
    expect(clampedMin.z1 - clampedMin.z0).toBe(2);

    const updated = configSchema.parse(applyRoiBoxMm(cfg, expanded));
    expect(updated.grid_x_max_m).toBeCloseTo(0.02, 6);
    expect(updated.grid_z_max_m).toBeCloseTo(0.06, 6);
  });

  it("moves ROI preserving width and height while clamping to domain limits", () => {
    const cfg = baseConfig();
    const start = getRoiBoxMm(cfg);
    const moved = moveRoiBox(start, 5, -4, 0.5);
    expect(moved.x1 - moved.x0).toBeCloseTo(start.x1 - start.x0, 6);
    expect(moved.z1 - moved.z0).toBeCloseTo(start.z1 - start.z0, 6);
    expect(moved.x0).toBe(-7);
    expect(moved.z0).toBe(11);

    const clamped = moveRoiBox(start, 500, -500, 0);
    expect(clamped.x1).toBe(100);
    expect(clamped.z0).toBe(1);
  });

  it("creates ROI from marquee corners and fits ROI to sources", () => {
    expect(createRoiFromCorners(5, 20, 5.5, 20.5, 0)).toBeNull();
    const box = createRoiFromCorners(10, 40, -10, 20, 1)!;
    expect(box).toEqual({ x0: -10, x1: 10, z0: 20, z1: 40 });

    const cfg = baseConfig();
    const fitted = fitRoiToSources(
      {
        ...cfg,
        sources: [
          { x_m: -0.005, z_m: 0.022, emission_s: 8e-6, amplitude: 1 },
          { x_m: 0.006, z_m: 0.036, emission_s: 8e-6, amplitude: 1 },
        ],
      },
      6,
    );
    expect(fitted).toEqual({ x0: -11, x1: 12, z0: 16, z1: 42 });
  });

  it("places microbubbles and transducers at exact canvas coordinates", () => {
    const cfg = baseConfig();
    const src = placeSourceAt(cfg, 4.3, 27.6, 0, 0.5)!;
    expect(src.x_m).toBeCloseTo(0.0045, 6);
    expect(src.z_m).toBeCloseTo(0.0275, 6);

    const arr = placeArrayAt(cfg, 20, 30, 0, undefined, 1)!;
    expect(arr.elements).toBe(64);
    expect(arr.x_m).toBeCloseTo(0.02, 6);
    expect(arr.z_m).toBeCloseTo(0.03, 6);
    expect(arr.angle_deg).toBe(90); // aimed left at ROI center (0, 30)
  });

  it("resizes linear/curved array aperture within valid pitch and computes exact acoustic TOF", () => {
    const cfg = baseConfig();
    const a1 = arrayList(cfg)[0];
    const widened = resizeArrayPitchFromHalfSpan(a1, 0.01575); // 31.5 mm / 63 = 0.5 mm pitch
    expect(widened.pitch_m).toBeCloseTo(0.0005, 6);

    const meas = measureAcousticSegment(0, 0, 0, 30, 1500);
    expect(meas.distanceMm).toBeCloseTo(30, 6);
    expect(meas.tofUs).toBeCloseTo(20, 6); // 30 mm / 1500 m/s = 20 µs exact
  });
});

describe("Acoustic array physics diagnostics and experimental PAM rig presets", () => {
  it("computes exact SI acoustic physics, grating-lobe thresholds, and custom-array median pitch", () => {
    const cfg = baseConfig();
    const p = computeAcousticArrayPhysics(cfg, 0, 0);
    // c = 1500 m/s, f0 = 1 MHz => lambda = 1.5 mm; pitch = 0.3 mm => 0.2 lambda
    expect(p.wavelengthMm).toBeCloseTo(1.5, 6);
    expect(p.effectivePitchMm).toBeCloseTo(0.3, 6);
    expect(p.pitchOverLambda).toBeCloseTo(0.2, 6);
    expect(p.gratingLobeRisk).toBe("safe");
    expect(p.apertureMm).toBeCloseTo(18.9, 6);
    // z_F = D^2 / (4 * lambda) = 18.9^2 / 6 = 59.535 mm
    expect(p.fresnelDistanceMm).toBeCloseTo((18.9 * 18.9) / (4 * 1.5), 6);
    expect(p.targetDistanceMm).toBeCloseTo(30, 6);
    const expectedFNum = 30 / 18.9;
    expect(p.fNumber).toBeCloseTo(expectedFNum, 6);
    expect(p.lateralResolutionMm).toBeCloseTo(1.5 * expectedFNum, 6);
    expect(p.axialResolutionMm).toBeCloseTo(
      7 * 1.5 * expectedFNum * expectedFNum,
      6,
    );

    // Grating lobe boundaries: 0.50 -> safe, 0.60 -> marginal, 0.80 -> aliasing
    const safeEdge = computeAcousticArrayPhysics({ ...cfg, pitch_m: 0.00075 });
    expect(safeEdge.gratingLobeRisk).toBe("safe");
    const marginal = computeAcousticArrayPhysics({ ...cfg, pitch_m: 0.0009 });
    expect(marginal.gratingLobeRisk).toBe("marginal");
    const aliasing = computeAcousticArrayPhysics({ ...cfg, pitch_m: 0.0012 });
    expect(aliasing.gratingLobeRisk).toBe("aliasing");

    // Custom array: median adjacent Euclidean distance across [0.4, 0.6, 0.8, 2.0] mm -> 0.7 mm
    const customCfg: Config = {
      ...cfg,
      channels: 5,
      arrays: [
        {
          name: "Custom",
          elements: 5,
          pitch_m: 0.0003,
          x_m: 0,
          z_m: 0,
          angle_deg: 0,
          shape: "custom",
          element_xz_m: [
            [-0.002, 0],
            [-0.0016, 0], // +0.4 mm
            [-0.001, 0], // +0.6 mm
            [-0.0002, 0], // +0.8 mm
            [0.0018, 0], // +2.0 mm
          ],
        },
      ],
    };
    const customPhys = computeAcousticArrayPhysics(customCfg, 0, 0);
    expect(customPhys.effectivePitchMm).toBeCloseTo(0.7, 6);

    // Fallback to ROI centre when sources array is empty
    const noSourcePhys = computeAcousticArrayPhysics(
      { ...cfg, sources: [] } as unknown as Config,
      0,
      0,
    );
    expect(noSourcePhys.targetDistanceMm).toBeCloseTo(30, 6);
  });

  it("builds valid non-overlapping inward-aimed rig presets within channel budgets", () => {
    const expectedCounts: Record<RigPresetId, number> = {
      single: 1,
      orthogonal: 2,
      opposed: 2,
      surround3: 3,
      cage4: 4,
      concave_focus: 1,
    };

    for (const samples of [4096, 16384] as const) {
      const cfg: Config = {
        ...baseConfig(),
        samples,
        active_channels: [0, 1, 2],
        receiver_offsets_m: Array.from({ length: 64 }, () => [0, 0]),
      };
      const roiCx = (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
      const roiCz = (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;

      for (const preset of Object.keys(RIG_PRESET_LABELS) as RigPresetId[]) {
        const built = configSchema.parse(buildArrayRigPreset(cfg, preset));
        const arrays = arrayList(built);
        expect(arrays).toHaveLength(expectedCounts[preset]);
        expect(built.channels).toBe(
          arrays.reduce((sum, a) => sum + a.elements, 0),
        );
        expect(built.channels * built.samples).toBeLessThanOrEqual(8_388_608);
        expect(built.channels).toBeLessThanOrEqual(1024);
        expect(built.pitch_m).toBe(arrays[0].pitch_m);
        expect(built.active_channels).toBeNull();
        expect(built.receiver_offsets_m).toBeUndefined();

        // No coincident receiver elements across the entire rig
        const positions = receiverPositions(built);
        expect(positions).toHaveLength(built.channels);
        const uniqueRounded = new Set(
          positions.map(([px, pz]) => `${Math.round(px * 1e5)},${Math.round(pz * 1e5)}`),
        );
        expect(uniqueRounded.size).toBe(built.channels);

        // Every array's receive normal aims inward at ROI centre
        for (const a of arrays) {
          const { nx, nz } = arrayOrientationVectors(a.angle_deg);
          const dx = roiCx - a.x_m;
          const dz = roiCz - a.z_m;
          const dist = Math.hypot(dx, dz);
          const dot = (nx * dx + nz * dz) / dist;
          expect(dot).toBeGreaterThan(0.999);
        }

        if (preset === "concave_focus") {
          expect(arrays[0].shape).toBe("concave");
          expect(arrays[0].radius_m).toBeDefined();
          expect((arrays[0].elements - 1) * arrays[0].pitch_m).toBeLessThanOrEqual(
            Math.PI * arrays[0].radius_m! - 1e-4 + 1e-9,
          );
        }
      }
    }

    // Even on a tiny 2 mm x 2 mm ROI, 4-array cage keeps all elements distinct
    const tinyRoiCfg: Config = {
      ...baseConfig(),
      grid_x_min_m: -0.001,
      grid_x_max_m: 0.001,
      grid_z_min_m: 0.029,
      grid_z_max_m: 0.031,
    };
    const tinyCage = configSchema.parse(buildArrayRigPreset(tinyRoiCfg, "cage4"));
    const tinyPositions = receiverPositions(tinyCage);
    const tinyUnique = new Set(
      tinyPositions.map(([px, pz]) => `${Math.round(px * 1e5)},${Math.round(pz * 1e5)}`),
    );
    expect(tinyUnique.size).toBe(tinyCage.channels);
  });
});
