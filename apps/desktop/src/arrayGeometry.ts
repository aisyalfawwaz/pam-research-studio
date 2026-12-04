import type { Config } from "../../../packages/contracts";

export type ArrayModel = NonNullable<Config["arrays"]>[number];
export type SourceModel = Config["sources"][number];

export const MAX_TOTAL_CHANNELS = 1024;
export const MAX_CAPTURE_SAMPLES_CHANNELS = 8_388_608;
export const MAX_ARRAYS = 8;
export const MAX_SOURCES = 8;

const roundMicron = (meters: number) => Math.round(meters * 1e6) / 1e6;

export function arrayList(cfg: Config): ArrayModel[] {
  return (
    cfg.arrays || [
      {
        name: "Array 1",
        elements: cfg.channels,
        pitch_m: cfg.pitch_m,
        x_m: 0,
        z_m: 0,
        angle_deg: 0,
      },
    ]
  );
}

export function localElements(array: ArrayModel): [number, number][] {
  if (array.shape === "custom" && array.element_xz_m) return array.element_xz_m;
  const radius = array.radius_m;
  const sign = array.shape === "concave" ? 1 : -1;
  return Array.from({ length: array.elements }, (_, i) => {
    const distance = (i - (array.elements - 1) / 2) * array.pitch_m;
    if (radius === undefined) return [distance, 0];
    const angle = distance / radius;
    return [
      radius * Math.sin(angle),
      sign * 2 * radius * Math.sin(angle / 2) ** 2,
    ];
  });
}

export function arrayOrientationVectors(angle_deg: number) {
  const rad = (angle_deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    /** Unit vector along local +u (element axis). */
    tx: cos,
    tz: sin,
    /** Unit vector along local +v (acoustic facing / concave direction). */
    nx: -sin,
    nz: cos,
    /** Unit vector along local -v (backing / label side behind probe). */
    bx: sin,
    bz: -cos,
  };
}

export function receiverPositions(cfg: Config): [number, number][] {
  return arrayList(cfg)
    .flatMap((a) => {
      const { tx, tz, nx, nz } = arrayOrientationVectors(a.angle_deg);
      return localElements(a).map(([u, v]): [number, number] => [
        a.x_m + u * tx + v * nx,
        a.z_m + u * tz + v * nz,
      ]);
    })
    .map(([x, z], i): [number, number] => [
      x + (cfg.receiver_offsets_m?.[i]?.[0] || 0),
      z + (cfg.receiver_offsets_m?.[i]?.[1] || 0),
    ]);
}

export function arrayApertureMeters(array: ArrayModel): number {
  if (array.shape === "custom" && array.element_xz_m?.length) {
    const xs = array.element_xz_m.map(([x]) => x);
    const zs = array.element_xz_m.map(([, z]) => z);
    return Math.hypot(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...zs) - Math.min(...zs),
    );
  }
  return Math.max(0, (array.elements - 1) * array.pitch_m);
}

export function maxChannelLimit(cfg: Config): number {
  return Math.min(
    MAX_TOTAL_CHANNELS,
    Math.floor(MAX_CAPTURE_SAMPLES_CHANNELS / Math.max(1, cfg.samples)),
  );
}

export function remainingChannelBudget(
  cfg: Config,
  arrays: ArrayModel[],
): number {
  const used = arrays.reduce((sum, a) => sum + a.elements, 0);
  return Math.max(0, maxChannelLimit(cfg) - used);
}

export function clampArrayPose(x_m: number, z_m: number): [number, number] {
  return [
    roundMicron(Math.max(-0.1, Math.min(0.1, x_m))),
    roundMicron(Math.max(-0.1, Math.min(0.15, z_m))),
  ];
}

export function clampSourcePose(x_m: number, z_m: number): [number, number] {
  return [
    roundMicron(Math.max(-0.1, Math.min(0.1, x_m))),
    roundMicron(Math.max(0.001, Math.min(0.15, z_m))),
  ];
}

export function snapMillimeters(valueMm: number, snapStepMm: number): number {
  if (snapStepMm > 0) {
    return Math.round(valueMm / snapStepMm) * snapStepMm;
  }
  return Math.round(valueMm * 100) / 100;
}

export function normalizeAngleDeg(angle: number): number {
  let a = ((angle + 180) % 360 + 360) % 360 - 180;
  if (Object.is(a, -0) || Math.abs(a + 180) < 1e-9) a = a < 0 ? 180 : 0;
  return Math.round(a * 10) / 10;
}

export function aimAngleAtPoint(
  x_m: number,
  z_m: number,
  targetX_m: number,
  targetZ_m: number,
): number {
  const dx = targetX_m - x_m;
  const dz = targetZ_m - z_m;
  if (Math.hypot(dx, dz) < 1e-9) return 0;
  return normalizeAngleDeg((Math.atan2(-dx, dz) * 180) / Math.PI);
}

function nextArrayName(existing: ArrayModel[]): string {
  const used = new Set(existing.map((a) => a.name));
  for (let n = existing.length + 1; n <= 99; n++) {
    const candidate = `Array ${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `Array ${existing.length + 1}`;
}

export function createNextArray(
  cfg: Config,
  existing: ArrayModel[],
  templateIndex = 0,
): ArrayModel | null {
  if (existing.length >= MAX_ARRAYS) return null;
  const budget = remainingChannelBudget(cfg, existing);
  if (budget < 2) return null;

  const template = existing[Math.min(templateIndex, existing.length - 1)] || {
    name: "Array 1",
    elements: cfg.channels,
    pitch_m: cfg.pitch_m,
    x_m: 0,
    z_m: 0,
    angle_deg: 0,
  };

  // Match the template array's exact element count & aperture whenever the channel budget permits.
  const elements = Math.max(2, Math.min(template.elements, budget));
  const pitch_m = template.pitch_m;
  const aperture = arrayApertureMeters({ ...template, elements, pitch_m });

  const cx = (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
  const cz = (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;
  const rx = Math.max(0.008, (cfg.grid_x_max_m - cfg.grid_x_min_m) / 2);
  const rz = Math.max(0.008, (cfg.grid_z_max_m - cfg.grid_z_min_m) / 2);
  const margin = Math.max(0.004, Math.min(0.012, aperture * 0.25));

  const ringCandidates: { x_m: number; z_m: number; angle_deg: number }[] = [
    // Right flank facing left into ROI
    { x_m: cx + rx + margin, z_m: cz, angle_deg: 90 },
    // Left flank facing right into ROI
    { x_m: cx - rx - margin, z_m: cz, angle_deg: -90 },
    // Bottom facing up into ROI
    { x_m: cx, z_m: cz + rz + margin, angle_deg: 180 },
    // Top-right diagonal aimed at ROI centre
    {
      x_m: cx + rx + margin * 0.6,
      z_m: Math.max(0, cz - rz - margin * 0.6),
      angle_deg: 45,
    },
    // Top-left diagonal aimed at ROI centre
    {
      x_m: cx - rx - margin * 0.6,
      z_m: Math.max(0, cz - rz - margin * 0.6),
      angle_deg: -45,
    },
    // Bottom-right diagonal aimed at ROI centre
    {
      x_m: cx + rx + margin * 0.6,
      z_m: cz + rz + margin * 0.6,
      angle_deg: 135,
    },
    // Bottom-left diagonal aimed at ROI centre
    {
      x_m: cx - rx - margin * 0.6,
      z_m: cz + rz + margin * 0.6,
      angle_deg: -135,
    },
    // Top offset fallback
    { x_m: cx, z_m: Math.max(-0.02, cz - rz - margin), angle_deg: 0 },
  ];

  // Choose the first ring slot that does not collide with an existing array centre.
  const chosen =
    ringCandidates.find((slot) => {
      const [sx, sz] = clampArrayPose(slot.x_m, slot.z_m);
      return existing.every((a) => Math.hypot(a.x_m - sx, a.z_m - sz) > 0.004);
    }) ?? ringCandidates[existing.length % ringCandidates.length];

  const [x_m, z_m] = clampArrayPose(chosen.x_m, chosen.z_m);
  const angle_deg =
    Math.abs(chosen.angle_deg) === 45 || Math.abs(chosen.angle_deg) === 135
      ? aimAngleAtPoint(x_m, z_m, cx, cz)
      : chosen.angle_deg;

  const created: ArrayModel = {
    name: nextArrayName(existing),
    elements,
    pitch_m,
    x_m,
    z_m,
    angle_deg,
  };

  if (
    (template.shape === "concave" || template.shape === "convex") &&
    template.radius_m !== undefined
  ) {
    const minRadius = Math.max(
      0.001,
      ((elements - 1) * pitch_m) / Math.PI + 1e-6,
    );
    created.shape = template.shape;
    created.radius_m = Math.max(template.radius_m, minRadius);
  } else if (
    template.shape === "custom" &&
    template.element_xz_m &&
    template.element_xz_m.length >= elements
  ) {
    created.shape = "custom";
    created.element_xz_m = template.element_xz_m
      .slice(0, elements)
      .map(([u, v]) => [u, v]);
  }

  return created;
}

export function createNextSource(
  cfg: Config,
  selectedIndex = 0,
): SourceModel | null {
  if (cfg.sources.length >= MAX_SOURCES) return null;
  const base =
    cfg.sources[Math.min(selectedIndex, cfg.sources.length - 1)] ||
    cfg.sources[0];
  const cx = (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
  const cz = (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;
  const stepX = Math.max(
    0.0025,
    Math.min(0.006, (cfg.grid_x_max_m - cfg.grid_x_min_m) * 0.22),
  );
  const stepZ = Math.max(
    0.0025,
    Math.min(0.006, (cfg.grid_z_max_m - cfg.grid_z_min_m) * 0.22),
  );

  const offsets: [number, number][] = [
    [stepX, 0],
    [-stepX, 0],
    [0, stepZ],
    [0, -stepZ],
    [stepX, stepZ],
    [-stepX, -stepZ],
    [stepX, -stepZ],
    [-stepX, stepZ],
    [stepX * 1.6, 0],
    [-stepX * 1.6, 0],
  ];

  let target: [number, number] | null = null;
  for (const [dx, dz] of offsets) {
    const [sx, sz] = clampSourcePose(cx + dx, cz + dz);
    if (cfg.sources.every((s) => Math.hypot(s.x_m - sx, s.z_m - sz) >= 0.0015)) {
      target = [sx, sz];
      break;
    }
  }
  const [x_m, z_m] =
    target ?? clampSourcePose(base.x_m + 0.003, base.z_m + 0.002);
  return {
    ...base,
    x_m,
    z_m,
    ...(base.bubble ? { bubble: { ...base.bubble } } : {}),
  };
}

export function fitElements(
  points: [number, number][],
  width: number,
  height: number,
) {
  const x = points.map(([x]) => x);
  const z = points.map(([, z]) => z);
  const left = Math.min(...x),
    right = Math.max(...x);
  const top = Math.min(...z),
    bottom = Math.max(...z);
  const scale = Math.min(
    width / Math.max(right - left, 1e-9),
    height / Math.max(bottom - top, 1e-9),
  );
  return points.map(([u, v]): [number, number] => [
    width / 2 + (u - (left + right) / 2) * scale,
    height / 2 + (v - (top + bottom) / 2) * scale,
  ]);
}
