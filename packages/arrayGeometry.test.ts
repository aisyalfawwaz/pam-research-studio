import { describe, expect, it } from "vitest";
import demo from "./contracts/demo.json";
import { configSchema } from "./contracts";
import type { Config } from "./contracts";
import {
  aimAngleAtPoint,
  arrayApertureMeters,
  arrayList,
  arrayOrientationVectors,
  clampArrayPose,
  clampSourcePose,
  createNextArray,
  createNextSource,
  receiverPositions,
} from "../apps/desktop/src/arrayGeometry";

const baseConfig = () => configSchema.parse(demo) as Config;

describe("multi-array and microbubble geometry", () => {
  it("creates proportionally sized non-overlapping arrays around the ROI", () => {
    const cfg = baseConfig();
    const first = arrayList(cfg);
    expect(first).toHaveLength(1);
    const firstAperture = arrayApertureMeters(first[0]);

    const second = createNextArray(cfg, first, 0)!;
    expect(second).not.toBeNull();
    expect(second.name).toBe("Array 2");
    expect(second.elements).toBe(first[0].elements);
    expect(second.pitch_m).toBe(first[0].pitch_m);
    expect(arrayApertureMeters(second)).toBeCloseTo(firstAperture, 9);
    expect(second.angle_deg).toBe(90);
    expect(second.x_m).toBeGreaterThan(cfg.grid_x_max_m);

    const third = createNextArray(cfg, [...first, second], 0)!;
    expect(third.name).toBe("Array 3");
    expect(third.elements).toBe(first[0].elements);
    expect(third.angle_deg).toBe(-90);
    expect(third.x_m).toBeLessThan(cfg.grid_x_min_m);

    const fourth = createNextArray(cfg, [...first, second, third], 0)!;
    expect(fourth.name).toBe("Array 4");
    expect(fourth.elements).toBe(first[0].elements);
    expect(fourth.angle_deg).toBe(180);
    expect(fourth.z_m).toBeGreaterThan(cfg.grid_z_max_m);

    const updated = configSchema.parse({
      ...cfg,
      arrays: [...first, second, third, fourth],
      channels: first[0].elements * 4,
    });
    expect(receiverPositions(updated)).toHaveLength(256);
  });

  it("preserves curved shape and respects the 64 MiB and 1024-channel limits", () => {
    const cfg = baseConfig();
    const curved = {
      name: "Array 1",
      elements: 64,
      pitch_m: 0.0003,
      x_m: 0,
      z_m: 0,
      angle_deg: 0,
      shape: "concave" as const,
      radius_m: 0.025,
    };
    const next = createNextArray(cfg, [curved], 0)!;
    expect(next.shape).toBe("concave");
    expect(next.radius_m).toBe(0.025);
    expect(next.elements).toBe(64);

    // Near 1024-channel cap, gracefully clamps remaining elements
    const tightCfg = { ...cfg, samples: 16384 }; // max 512 channels at 16384 samples
    const big = { ...curved, elements: 500, shape: undefined, radius_m: undefined };
    const clamped = createNextArray(tightCfg, [big], 0)!;
    expect(clamped.elements).toBe(12);
    expect(createNextArray(tightCfg, [big, clamped], 0)).toBeNull();
  });

  it("aims array receive facing normal directly at a target point", () => {
    expect(aimAngleAtPoint(0, 0, 0, 0.03)).toBe(0);
    expect(aimAngleAtPoint(0.02, 0.03, 0, 0.03)).toBe(90);
    expect(aimAngleAtPoint(-0.02, 0.03, 0, 0.03)).toBe(-90);
    expect(aimAngleAtPoint(0, 0.05, 0, 0.03)).toBe(180);

    const angle = aimAngleAtPoint(0.015, 0.015, 0, 0.03);
    const { nx, nz } = arrayOrientationVectors(angle);
    const dx = -0.015;
    const dz = 0.015;
    const norm = Math.hypot(dx, dz);
    expect(nx).toBeCloseTo(dx / norm, 2);
    expect(nz).toBeCloseTo(dz / norm, 2);
  });

  it("places new sources cleanly inside the ROI and clamps poses", () => {
    const cfg = baseConfig();
    const s2 = createNextSource(cfg, 0)!;
    expect(Math.hypot(s2.x_m - cfg.sources[0].x_m, s2.z_m - cfg.sources[0].z_m)).toBeGreaterThanOrEqual(0.0015);
    expect(clampArrayPose(0.5, -0.5)).toEqual([0.1, -0.1]);
    expect(clampSourcePose(-0.5, -0.02)).toEqual([-0.1, 0.001]);
  });
});
