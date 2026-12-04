import { configSchema } from "../../../packages/contracts";
import type { Config } from "../../../packages/contracts";
import {
  MAX_ARRAYS,
  MAX_SOURCES,
  aimAngleAtPoint,
  arrayApertureMeters,
  arrayList,
  clampArrayPose,
  clampSourcePose,
  createNextArray,
  localElements,
  maxChannelLimit,
  normalizeAngleDeg,
  remainingChannelBudget,
  snapMillimeters,
} from "./arrayGeometry";
import type { ArrayModel, SourceModel } from "./arrayGeometry";

export type RoiHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const ROI_MIN_SPAN_MM = 2;
export const ROI_X_MIN_MM = -100;
export const ROI_X_MAX_MM = 100;
export const ROI_Z_MIN_MM = 1;
export const ROI_Z_MAX_MM = 150;

const roundMicron = (m: number) => Math.round(m * 1e6) / 1e6;

export interface RoiBoxMm {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export function getRoiBoxMm(cfg: Config): RoiBoxMm {
  return {
    x0: cfg.grid_x_min_m * 1000,
    x1: cfg.grid_x_max_m * 1000,
    z0: cfg.grid_z_min_m * 1000,
    z1: cfg.grid_z_max_m * 1000,
  };
}

export function applyRoiBoxMm(cfg: Config, box: RoiBoxMm): Config {
  const x0 = Math.max(
    ROI_X_MIN_MM,
    Math.min(ROI_X_MAX_MM - ROI_MIN_SPAN_MM, box.x0),
  );
  const x1 = Math.max(x0 + ROI_MIN_SPAN_MM, Math.min(ROI_X_MAX_MM, box.x1));
  const z0 = Math.max(
    ROI_Z_MIN_MM,
    Math.min(ROI_Z_MAX_MM - ROI_MIN_SPAN_MM, box.z0),
  );
  const z1 = Math.max(z0 + ROI_MIN_SPAN_MM, Math.min(ROI_Z_MAX_MM, box.z1));
  return {
    ...cfg,
    grid_x_min_m: roundMicron(x0 / 1000),
    grid_x_max_m: roundMicron(x1 / 1000),
    grid_z_min_m: roundMicron(z0 / 1000),
    grid_z_max_m: roundMicron(z1 / 1000),
  };
}

export function resizeRoiByHandle(
  startBox: RoiBoxMm,
  handle: RoiHandle,
  worldXMm: number,
  worldZMm: number,
  snapMm = 0,
): RoiBoxMm {
  const sx = snapMillimeters(worldXMm, snapMm);
  const sz = snapMillimeters(worldZMm, snapMm);
  let { x0, x1, z0, z1 } = startBox;

  if (handle.includes("w")) {
    x0 = Math.max(ROI_X_MIN_MM, Math.min(x1 - ROI_MIN_SPAN_MM, sx));
  }
  if (handle.includes("e")) {
    x1 = Math.min(ROI_X_MAX_MM, Math.max(x0 + ROI_MIN_SPAN_MM, sx));
  }
  if (handle.includes("n")) {
    z0 = Math.max(ROI_Z_MIN_MM, Math.min(z1 - ROI_MIN_SPAN_MM, sz));
  }
  if (handle.includes("s")) {
    z1 = Math.min(ROI_Z_MAX_MM, Math.max(z0 + ROI_MIN_SPAN_MM, sz));
  }
  return { x0, x1, z0, z1 };
}

export function moveRoiBox(
  startBox: RoiBoxMm,
  dxMm: number,
  dzMm: number,
  snapMm = 0,
): RoiBoxMm {
  const width = startBox.x1 - startBox.x0;
  const height = startBox.z1 - startBox.z0;
  const rawX0 = snapMillimeters(startBox.x0 + dxMm, snapMm);
  const rawZ0 = snapMillimeters(startBox.z0 + dzMm, snapMm);
  const x0 = Math.max(ROI_X_MIN_MM, Math.min(ROI_X_MAX_MM - width, rawX0));
  const z0 = Math.max(ROI_Z_MIN_MM, Math.min(ROI_Z_MAX_MM - height, rawZ0));
  return {
    x0,
    x1: Math.round((x0 + width) * 100) / 100,
    z0,
    z1: Math.round((z0 + height) * 100) / 100,
  };
}

export function createRoiFromCorners(
  axMm: number,
  azMm: number,
  bxMm: number,
  bzMm: number,
  snapMm = 0,
): RoiBoxMm | null {
  const xA = snapMillimeters(axMm, snapMm);
  const zA = snapMillimeters(azMm, snapMm);
  const xB = snapMillimeters(bxMm, snapMm);
  const zB = snapMillimeters(bzMm, snapMm);
  const x0 = Math.max(ROI_X_MIN_MM, Math.min(xA, xB));
  const x1 = Math.min(ROI_X_MAX_MM, Math.max(xA, xB));
  const z0 = Math.max(ROI_Z_MIN_MM, Math.min(zA, zB));
  const z1 = Math.min(ROI_Z_MAX_MM, Math.max(zA, zB));
  if (x1 - x0 < ROI_MIN_SPAN_MM || z1 - z0 < ROI_MIN_SPAN_MM) return null;
  return { x0, x1, z0, z1 };
}

export function fitRoiToSources(cfg: Config, padMm = 8): RoiBoxMm {
  const xs = cfg.sources.map((s) => s.x_m * 1000);
  const zs = cfg.sources.map((s) => s.z_m * 1000);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const x0 = Math.max(ROI_X_MIN_MM, Math.floor(minX - padMm));
  const x1 = Math.min(ROI_X_MAX_MM, Math.ceil(maxX + padMm));
  const z0 = Math.max(ROI_Z_MIN_MM, Math.floor(minZ - padMm));
  const z1 = Math.min(ROI_Z_MAX_MM, Math.ceil(maxZ + padMm));
  return {
    x0,
    x1: Math.max(x0 + ROI_MIN_SPAN_MM, x1),
    z0,
    z1: Math.max(z0 + ROI_MIN_SPAN_MM, z1),
  };
}

export function placeSourceAt(
  cfg: Config,
  xMm: number,
  zMm: number,
  templateIndex = 0,
  snapMm = 0,
): SourceModel | null {
  if (cfg.sources.length >= MAX_SOURCES) return null;
  const base =
    cfg.sources[Math.min(templateIndex, cfg.sources.length - 1)] ||
    cfg.sources[0];
  const [x_m, z_m] = clampSourcePose(
    snapMillimeters(xMm, snapMm) / 1000,
    snapMillimeters(zMm, snapMm) / 1000,
  );
  return {
    ...base,
    x_m,
    z_m,
    ...(base.bubble ? { bubble: { ...base.bubble } } : {}),
  };
}

export function placeArrayAt(
  cfg: Config,
  xMm: number,
  zMm: number,
  templateIndex = 0,
  angleDeg?: number,
  snapMm = 0,
): ArrayModel | null {
  const existing = arrayList(cfg);
  if (existing.length >= MAX_ARRAYS) return null;
  if (remainingChannelBudget(cfg, existing) < 2) return null;
  const created = createNextArray(cfg, existing, templateIndex);
  if (!created) return null;
  const [x_m, z_m] = clampArrayPose(
    snapMillimeters(xMm, snapMm) / 1000,
    snapMillimeters(zMm, snapMm) / 1000,
  );
  const roiCx = (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
  const roiCz = (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;
  const resolvedAngle =
    angleDeg !== undefined
      ? normalizeAngleDeg(angleDeg)
      : aimAngleAtPoint(x_m, z_m, roiCx, roiCz);
  return {
    ...created,
    x_m,
    z_m,
    angle_deg: resolvedAngle,
  };
}

export function resizeArrayPitchFromHalfSpan(
  array: ArrayModel,
  halfSpanMeters: number,
): ArrayModel {
  if (array.shape === "custom" || array.elements < 2) return array;
  const fullSpan = Math.max(0.0005, Math.abs(halfSpanMeters) * 2);
  const maxPitchByCurve =
    array.radius_m !== undefined
      ? (Math.PI * array.radius_m) / (array.elements - 1) - 1e-7
      : 0.002;
  const maxPitch = Math.min(0.002, maxPitchByCurve);
  const rawPitch = fullSpan / (array.elements - 1);
  const clampedPitch = Math.max(0.00005, Math.min(maxPitch, rawPitch));
  const pitch_m = Math.round(clampedPitch * 1e6) / 1e6;
  return {
    ...array,
    pitch_m: Math.max(0.00005, Math.min(maxPitch, pitch_m)),
  };
}

export interface AcousticMeasurement {
  dxMm: number;
  dzMm: number;
  distanceMm: number;
  angleDeg: number;
  tofUs: number;
}

export function measureAcousticSegment(
  x1Mm: number,
  z1Mm: number,
  x2Mm: number,
  z2Mm: number,
  soundSpeedMs: number,
): AcousticMeasurement {
  const dxMm = x2Mm - x1Mm;
  const dzMm = z2Mm - z1Mm;
  const distanceMm = Math.hypot(dxMm, dzMm);
  const angleDeg = (Math.atan2(dzMm, dxMm) * 180) / Math.PI;
  const tofUs = ((distanceMm / 1000) / Math.max(1, soundSpeedMs)) * 1e6;
  return { dxMm, dzMm, distanceMm, angleDeg, tofUs };
}

export interface AcousticArrayPhysics {
  wavelengthMm: number;
  effectivePitchMm: number;
  pitchOverLambda: number;
  gratingLobeRisk: "safe" | "marginal" | "aliasing";
  apertureMm: number;
  fresnelDistanceMm: number;
  targetDistanceMm: number;
  fNumber: number;
  lateralResolutionMm: number;
  axialResolutionMm: number;
}

/**
 * Compute first-principles homogeneous-medium acoustic array metrics in SI units:
 * - lambda = c / f0
 * - Fresnel / Rayleigh transition distance z_F = D^2 / (4 lambda)
 * - F-number F# = z / D
 * - Diffraction-limited lateral FWHM ~ lambda * F#, axial DOF ~ 7 * lambda * F#^2
 */
export function computeAcousticArrayPhysics(
  cfg: Config,
  arrayIndex = 0,
  sourceIndex = 0,
): AcousticArrayPhysics {
  const arrays = arrayList(cfg);
  const arr =
    arrays[Math.max(0, Math.min(arrayIndex, arrays.length - 1))] ?? arrays[0];

  const wavelengthM = cfg.sound_speed_m_s / Math.max(1e3, cfg.frequency_hz);

  let effectivePitchM = arr.pitch_m;
  if (arr.shape === "custom") {
    const pts = localElements(arr);
    if (pts.length >= 2) {
      const dists: number[] = [];
      for (let i = 1; i < pts.length; i++) {
        dists.push(
          Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
        );
      }
      dists.sort((a, b) => a - b);
      const mid = Math.floor(dists.length / 2);
      const median =
        dists.length % 2 === 1 ? dists[mid] : (dists[mid - 1] + dists[mid]) / 2;
      if (median > 0) effectivePitchM = median;
    }
  }

  const pitchOverLambda = effectivePitchM / wavelengthM;
  const gratingLobeRisk: AcousticArrayPhysics["gratingLobeRisk"] =
    pitchOverLambda <= 0.501
      ? "safe"
      : pitchOverLambda <= 0.75
        ? "marginal"
        : "aliasing";

  const apertureM = Math.max(effectivePitchM, arrayApertureMeters(arr));
  const fresnelDistanceMm = ((apertureM * apertureM) / (4 * wavelengthM)) * 1000;

  const target =
    cfg.sources.length > 0
      ? cfg.sources[Math.max(0, Math.min(sourceIndex, cfg.sources.length - 1))]
      : undefined;
  const tx = target ? target.x_m : (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
  const tz = target ? target.z_m : (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;
  const targetDistanceM = Math.max(0.0005, Math.hypot(tx - arr.x_m, tz - arr.z_m));

  const fNumber = targetDistanceM / Math.max(apertureM, 1e-6);
  const lateralResolutionMm = wavelengthM * fNumber * 1000;
  const axialResolutionMm = 7 * wavelengthM * fNumber * fNumber * 1000;

  return {
    wavelengthMm: wavelengthM * 1000,
    effectivePitchMm: effectivePitchM * 1000,
    pitchOverLambda,
    gratingLobeRisk,
    apertureMm: apertureM * 1000,
    fresnelDistanceMm,
    targetDistanceMm: targetDistanceM * 1000,
    fNumber,
    lateralResolutionMm,
    axialResolutionMm,
  };
}

export type RigPresetId =
  | "single"
  | "orthogonal"
  | "opposed"
  | "surround3"
  | "cage4"
  | "concave_focus";

export const RIG_PRESET_LABELS: Record<RigPresetId, string> = {
  single: "1-array linear (top)",
  orthogonal: "2-array orthogonal (90°)",
  opposed: "2-array opposed (180°)",
  surround3: "3-array surround (120°)",
  cage4: "4-array ring cage",
  concave_focus: "Concave focused arc",
};

const PRESET_ARRAY_COUNTS: Record<RigPresetId, number> = {
  single: 1,
  orthogonal: 2,
  opposed: 2,
  surround3: 3,
  cage4: 4,
  concave_focus: 1,
};

/**
 * Construct a schema-valid experimental PAM transducer rig around the current ROI,
 * respecting the 1024-channel & 64 MiB capture budgets and aiming every array inward.
 */
export function buildArrayRigPreset(cfg: Config, preset: RigPresetId): Config {
  const cap = maxChannelLimit(cfg);
  const arrayCount = PRESET_ARRAY_COUNTS[preset];
  const minPerArray = arrayCount === 1 ? 4 : 2;
  const elements = Math.max(
    minPerArray,
    Math.min(64, Math.floor(cap / arrayCount)),
  );

  const baseArrays = arrayList(cfg);
  const basePitch = Math.max(
    0.00005,
    Math.min(0.002, baseArrays[0]?.pitch_m ?? cfg.pitch_m),
  );

  const roiX0 = cfg.grid_x_min_m;
  const roiX1 = cfg.grid_x_max_m;
  const roiZ0 = cfg.grid_z_min_m;
  const roiZ1 = cfg.grid_z_max_m;
  const roiCx = (roiX0 + roiX1) / 2;
  const roiCz = (roiZ0 + roiZ1) / 2;
  const rx = Math.max(0.002, (roiX1 - roiX0) / 2);
  const rz = Math.max(0.002, (roiZ1 - roiZ0) / 2);

  let arrays: ArrayModel[];

  if (preset === "concave_focus") {
    const [arrayX, arrayZ] = clampArrayPose(
      roiCx,
      Math.max(-0.02, roiZ0 - 0.012),
    );
    const radius_m = roundMicron(
      Math.min(
        1,
        Math.max(
          roiCz - arrayZ,
          ((elements - 1) * basePitch) / Math.PI + 0.002,
          0.015,
        ),
      ),
    );
    const maxPitchForArc = Math.max(
      0.00005,
      (Math.PI * radius_m - 1e-4) / Math.max(1, elements - 1),
    );
    const pitch = Math.max(
      0.00005,
      Math.min(
        0.002,
        Math.floor(Math.min(basePitch, maxPitchForArc) * 1e6) / 1e6,
      ),
    );
    arrays = [
      {
        name: "Array 1",
        elements,
        pitch_m: pitch,
        x_m: arrayX,
        z_m: arrayZ,
        angle_deg: aimAngleAtPoint(arrayX, arrayZ, roiCx, roiCz),
        shape: "concave",
        radius_m,
      },
    ];
  } else {
    const halfAperture = ((elements - 1) * basePitch) / 2;
    const margin = 0.006;
    const dx = Math.max(rx, halfAperture) + margin;
    const dz = Math.max(rz, halfAperture) + margin;

    let rawCenters: [number, number][];
    if (preset === "single") {
      rawCenters = [[roiCx, Math.max(-0.02, roiZ0 - 0.012)]];
    } else if (preset === "orthogonal") {
      const sideX = roiCx + dx <= 0.1 ? roiCx + dx : roiCx - dx;
      rawCenters = [
        [roiCx, roiCz - dz],
        [sideX, roiCz],
      ];
    } else if (preset === "opposed") {
      rawCenters = [
        [roiCx, roiCz - dz],
        [roiCx, roiCz + dz],
      ];
    } else if (preset === "surround3") {
      const radius = Math.max(Math.hypot(rx, rz), halfAperture) + margin;
      rawCenters = [
        [roiCx, roiCz - radius],
        [
          roiCx + radius * Math.cos(Math.PI / 6),
          roiCz + radius * Math.sin(Math.PI / 6),
        ],
        [
          roiCx - radius * Math.cos(Math.PI / 6),
          roiCz + radius * Math.sin(Math.PI / 6),
        ],
      ];
    } else {
      rawCenters = [
        [roiCx, roiCz - dz],
        [roiCx + dx, roiCz],
        [roiCx, roiCz + dz],
        [roiCx - dx, roiCz],
      ];
    }

    arrays = rawCenters.map(([rawX, rawZ], i) => {
      const [x_m, z_m] = clampArrayPose(rawX, rawZ);
      return {
        name: `Array ${i + 1}`,
        elements,
        pitch_m: basePitch,
        x_m,
        z_m,
        angle_deg: aimAngleAtPoint(x_m, z_m, roiCx, roiCz),
      };
    });
  }

  return configSchema.parse({
    ...cfg,
    arrays,
    channels: arrays.reduce((sum, a) => sum + a.elements, 0),
    pitch_m: arrays[0].pitch_m,
    active_channels: null,
    receiver_offsets_m: undefined,
  });
}
