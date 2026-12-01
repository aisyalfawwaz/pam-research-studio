import type { Config } from "../../../packages/contracts";
export type ArrayModel = NonNullable<Config["arrays"]>[number];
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
export function receiverPositions(cfg: Config): [number, number][] {
  return arrayList(cfg)
    .flatMap((a) => {
      const angle = (a.angle_deg * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return localElements(a).map(([u, v]): [number, number] => [
        a.x_m + u * cos - v * sin,
        a.z_m + u * sin + v * cos,
      ]);
    })
    .map(([x, z], i): [number, number] => [
      x + (cfg.receiver_offsets_m?.[i]?.[0] || 0),
      z + (cfg.receiver_offsets_m?.[i]?.[1] || 0),
    ]);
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
