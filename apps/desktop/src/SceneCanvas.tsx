import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Compass,
  Copy,
  Grid3X3,
  Hand,
  Magnet,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Scan,
  Trash2,
  X,
} from "lucide-react";
import type { Config } from "../../../packages/contracts";
import type { Cursor } from "./plots";
import {
  MAX_ARRAYS,
  MAX_SOURCES,
  aimAngleAtPoint,
  arrayApertureMeters,
  arrayList,
  arrayOrientationVectors,
  clampArrayPose,
  clampSourcePose,
  createNextArray,
  createNextSource,
  localElements,
  normalizeAngleDeg,
  receiverPositions,
  remainingChannelBudget,
  snapMillimeters,
} from "./arrayGeometry";
import {
  RIG_PRESET_LABELS,
  applyRoiBoxMm,
  buildArrayRigPreset,
  createRoiFromCorners,
  fitRoiToSources,
  getRoiBoxMm,
  measureAcousticSegment,
  moveRoiBox,
  placeArrayAt,
  placeSourceAt,
  resizeArrayPitchFromHalfSpan,
  resizeRoiByHandle,
} from "./sceneGeometry";
import type { RigPresetId, RoiBoxMm, RoiHandle } from "./sceneGeometry";
import {
  BeamConeIcon,
  CaliperIcon,
  MicrobubbleIcon,
  RoiFrameIcon,
  TransducerIcon,
} from "./SceneIcons";

export type SceneTool = "select" | "source" | "array" | "roi" | "measure" | "pan";
type ActiveKind = "array" | "source" | "roi";

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.max(200, width), height: Math.max(140, height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}

function ticks(low: number, high: number, count = 6) {
  const raw = (high - low) / count,
    scale = 10 ** Math.floor(Math.log10(raw || 1)),
    fraction = raw / scale;
  const step =
    (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * scale;
  const result: number[] = [];
  for (let x = Math.ceil(low / step) * step; x <= high + step * 1e-7; x += step)
    result.push(Math.abs(x) < step * 1e-7 ? 0 : x);
  return result;
}

function tickLabel(value: number, span: number) {
  if (Math.abs(value) >= 10000 || (value !== 0 && Math.abs(value) < 0.001))
    return value.toExponential(1);
  return value
    .toFixed(Math.max(0, Math.min(4, 2 - Math.floor(Math.log10(span || 1)))))
    .replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

function chooseScaleBarMm(unitPxPerMm: number): number {
  const candidates = [0.5, 1, 2, 5, 10, 20, 25, 50];
  const targetPx = 74;
  let best = candidates[0];
  let bestDiff = Infinity;
  for (const mm of candidates) {
    const px = mm * unitPxPerMm;
    if (px >= 34 && px <= 135) {
      const diff = Math.abs(px - targetPx);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = mm;
      }
    }
  }
  return best;
}

const ROI_HANDLES: {
  id: RoiHandle;
  label: string;
  cursor: string;
  fx: (b: RoiBoxMm) => number;
  fz: (b: RoiBoxMm) => number;
}[] = [
  { id: "nw", label: "north-west", cursor: "nwse-resize", fx: (b) => b.x0, fz: (b) => b.z0 },
  { id: "n", label: "north", cursor: "ns-resize", fx: (b) => (b.x0 + b.x1) / 2, fz: (b) => b.z0 },
  { id: "ne", label: "north-east", cursor: "nesw-resize", fx: (b) => b.x1, fz: (b) => b.z0 },
  { id: "e", label: "east", cursor: "ew-resize", fx: (b) => b.x1, fz: (b) => (b.z0 + b.z1) / 2 },
  { id: "se", label: "south-east", cursor: "nwse-resize", fx: (b) => b.x1, fz: (b) => b.z1 },
  { id: "s", label: "south", cursor: "ns-resize", fx: (b) => (b.x0 + b.x1) / 2, fz: (b) => b.z1 },
  { id: "sw", label: "south-west", cursor: "nesw-resize", fx: (b) => b.x0, fz: (b) => b.z1 },
  { id: "w", label: "west", cursor: "ew-resize", fx: (b) => b.x0, fz: (b) => (b.z0 + b.z1) / 2 },
];

export function ScenePlot({
  selectedArray = 0,
  onSelectArray = () => {},
  onGestureStart = () => {},
  onGestureEnd = () => {},
  cfg,
  onChange,
  selectedSource,
  onSelectSource,
  onCursor,
  disabled,
  reset = 0,
}: {
  selectedArray?: number;
  onSelectArray?: (i: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  cfg: Config;
  onChange: (cfg: Config) => void;
  selectedSource: number;
  onSelectSource: (i: number) => void;
  onCursor?: (cursor: Cursor) => void;
  disabled: boolean;
  reset?: number;
}) {
  const { ref, width, height } = useSize();
  const [tool, setTool] = useState<SceneTool>("select");
  const [activeKind, setActiveKind] = useState<ActiveKind>("array");
  const [zoom, setZoom] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [equalAxes, setEqualAxes] = useState(true);
  const [snapMm, setSnapMm] = useState(0);
  const [showGrid, setShowGrid] = useState(true);
  const [showBeams, setShowBeams] = useState(true);
  const [hud, setHud] = useState<string | null>(null);
  const [hoverWorld, setHoverWorld] = useState<[number, number] | null>(null);
  const [placeAngleOverride, setPlaceAngleOverride] = useState<number | null>(null);
  const [roiDraft, setRoiDraft] = useState<{
    x0: number;
    z0: number;
    x1: number;
    z1: number;
  } | null>(null);
  const [measureSeg, setMeasureSeg] = useState<{
    x1: number;
    z1: number;
    x2: number;
    z2: number;
  } | null>(null);

  const svg = useRef<SVGSVGElement>(null);

  type SceneBounds = { xMin: number; xMax: number; zMin: number; zMax: number };
  const dragSourceRef = useRef<number | null>(null);
  const dragArrayRef = useRef<{ index: number; dx: number; dz: number } | null>(
    null,
  );
  const rotateArrayRef = useRef<{ index: number } | null>(null);
  const stretchArrayRef = useRef<{ index: number } | null>(null);
  const roiResizeRef = useRef<{ handle: RoiHandle; startBox: RoiBoxMm } | null>(
    null,
  );
  const roiMoveRef = useRef<{
    startX: number;
    startZ: number;
    startBox: RoiBoxMm;
  } | null>(null);
  const roiDrawRef = useRef<{ x0: number; z0: number } | null>(null);
  const measureDrawRef = useRef<{ x1: number; z1: number } | null>(null);
  const panDragRef = useRef<{
    clientX: number;
    clientY: number;
    ox: number;
    oy: number;
  } | null>(null);
  const frozenBounds = useRef<SceneBounds | null>(null);

  const arrays = useMemo(() => arrayList(cfg), [cfg]);
  const elements = useMemo(() => receiverPositions(cfg), [cfg]);
  const safeSelectedArray = Math.min(
    selectedArray,
    Math.max(0, arrays.length - 1),
  );
  const safeSelectedSource = Math.min(
    selectedSource,
    Math.max(0, cfg.sources.length - 1),
  );
  const roiBox = useMemo(() => getRoiBoxMm(cfg), [cfg]);
  const duplicateActiveRef = useRef<() => void>(() => {});

  useEffect(() => {
    setZoom(1);
    setPanOffset({ x: 0, y: 0 });
  }, [reset]);

  // Global canvas tool keyboard shortcuts (only when focus is outside form inputs).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "d"
      ) {
        if (disabled) return;
        event.preventDefault();
        duplicateActiveRef.current();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "v") setTool("select");
      else if (key === "b" && !disabled) {
        setTool("source");
        setPlaceAngleOverride(null);
      } else if (key === "t" && !disabled) {
        setTool("array");
        setPlaceAngleOverride(null);
      } else if (key === "r" && !disabled) setTool("roi");
      else if (key === "m") setTool("measure");
      else if (key === "h") setTool("pan");
      else if (key === "escape") {
        setTool("select");
        setRoiDraft(null);
        setPlaceAngleOverride(null);
        setHud(null);
      } else if (tool === "array" && (event.key === "[" || event.key === "]")) {
        event.preventDefault();
        const delta = event.key === "]" ? 15 : -15;
        setPlaceAngleOverride((prev) =>
          normalizeAngleDeg((prev ?? 0) + delta),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, tool]);

  const computedBounds = useMemo<SceneBounds>(() => {
    const xs = [
      roiBox.x0,
      roiBox.x1,
      ...cfg.sources.map((s) => s.x_m * 1000),
      ...elements.map((p) => p[0] * 1000),
    ];
    const zs = [
      roiBox.z0,
      roiBox.z1,
      ...cfg.sources.map((s) => s.z_m * 1000),
      ...elements.map((p) => p[1] * 1000),
    ];
    const rawXMin = Math.min(-14, ...xs);
    const rawXMax = Math.max(14, ...xs);
    const rawZMin = Math.min(0, ...zs);
    const rawZMax = Math.max(46, ...zs);
    const spanX = Math.max(24, rawXMax - rawXMin);
    const spanZ = Math.max(36, rawZMax - rawZMin);
    const padX = Math.max(6, spanX * 0.14);
    const padTop = Math.max(7, spanZ * 0.15);
    const padBottom = Math.max(5, spanZ * 0.1);
    return {
      xMin: rawXMin - padX,
      xMax: rawXMax + padX,
      zMin: rawZMin - padTop,
      zMax: rawZMax + padBottom,
    };
  }, [roiBox, cfg.sources, elements]);

  const activeBounds = frozenBounds.current ?? computedBounds;
  const centerX = (activeBounds.xMin + activeBounds.xMax) / 2 + panOffset.x;
  const centerZ = (activeBounds.zMin + activeBounds.zMax) / 2 + panOffset.y;
  const spanX = Math.max(10, activeBounds.xMax - activeBounds.xMin);
  const spanZ = Math.max(10, activeBounds.zMax - activeBounds.zMin);

  const left = 52,
    top = 12,
    w = Math.max(80, width - 70),
    h = Math.max(60, height - 46);

  const common = Math.min(w / spanX, h / spanZ) * zoom;
  const unitX = equalAxes ? common : (w / spanX) * zoom;
  const unitY = equalAxes ? common : (h / spanZ) * zoom;

  const x = (mm: number) => left + w / 2 + (mm - centerX) * unitX;
  const y = (mm: number) => top + h / 2 + (mm - centerZ) * unitY;
  const invX = (pxVal: number) => centerX + (pxVal - left - w / 2) / unitX;
  const invY = (pyVal: number) => centerZ + (pyVal - top - h / 2) / unitY;

  const xrange: [number, number] = [invX(left), invX(left + w)];
  const yrange: [number, number] = [invY(top), invY(top + h)];

  const zoomStateRef = useRef({ zoom, panOffset, centerX, centerZ, unitX, unitY });
  zoomStateRef.current = { zoom, panOffset, centerX, centerZ, unitX, unitY };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const s = zoomStateRef.current;
      const pxVal = event.clientX - rect.left;
      const pyVal = event.clientY - rect.top;
      const worldX = s.centerX + (pxVal - left - w / 2) / s.unitX;
      const worldZ = s.centerZ + (pyVal - top - h / 2) / s.unitY;
      const factor = event.deltaY > 0 ? 1 / 1.18 : 1.18;
      const nextZoom = Math.max(0.35, Math.min(8, s.zoom * factor));
      const ratio = nextZoom / s.zoom;
      const nextUnitX = s.unitX * ratio;
      const nextUnitY = s.unitY * ratio;
      const nextCenterX = worldX - (pxVal - left - w / 2) / nextUnitX;
      const nextCenterZ = worldZ - (pyVal - top - h / 2) / nextUnitY;
      setZoom(nextZoom);
      setPanOffset((prev) => ({
        x: prev.x + (nextCenterX - s.centerX),
        y: prev.y + (nextCenterZ - s.centerZ),
      }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [w, h]);

  const moveSource = (index: number, mxMm: number, mzMm: number) => {
    const [x_m, z_m] = clampSourcePose(mxMm / 1000, mzMm / 1000);
    onChange({
      ...cfg,
      sources: cfg.sources.map((s, i) =>
        i === index ? { ...s, x_m, z_m } : s,
      ),
    });
    return [x_m * 1000, z_m * 1000] as const;
  };

  const commitArrays = (
    next: typeof arrays,
    resetMask = false,
  ) => {
    onChange({
      ...cfg,
      arrays: next,
      channels: next.reduce((sum, item) => sum + item.elements, 0),
      pitch_m: next[0]?.pitch_m ?? cfg.pitch_m,
      active_channels: resetMask ? null : cfg.active_channels,
      receiver_offsets_m: resetMask ? undefined : cfg.receiver_offsets_m,
    });
  };

  const updateArray = (
    index: number,
    patch: Partial<(typeof arrays)[number]>,
  ) => {
    commitArrays(
      arrays.map((a, i) => (i === index ? { ...a, ...patch } : a)),
      false,
    );
  };

  const canAddSource = !disabled && cfg.sources.length < MAX_SOURCES;
  const canAddArray =
    !disabled &&
    arrays.length < MAX_ARRAYS &&
    remainingChannelBudget(cfg, arrays) >= 2;

  const handleQuickAddSource = () => {
    const next = createNextSource(cfg, safeSelectedSource);
    if (!next) return;
    onChange({ ...cfg, sources: [...cfg.sources, next] });
    onSelectSource(cfg.sources.length);
    setActiveKind("source");
  };

  const handleQuickAddArray = (templateIdx = 0) => {
    const next = createNextArray(cfg, arrays, templateIdx);
    if (!next) return;
    commitArrays([...arrays, next], true);
    onSelectArray(arrays.length);
    setActiveKind("array");
  };

  duplicateActiveRef.current = () => {
    if (disabled) return;
    if (activeKind === "source") {
      handleQuickAddSource();
    } else if (activeKind === "array") {
      handleQuickAddArray(safeSelectedArray);
    }
  };

  const handleDeleteActive = () => {
    if (disabled) return;
    if (activeKind === "source" && cfg.sources.length > 1) {
      onChange({
        ...cfg,
        sources: cfg.sources.filter((_, i) => i !== safeSelectedSource),
      });
      onSelectSource(Math.max(0, safeSelectedSource - 1));
    } else if (activeKind === "array" && arrays.length > 1) {
      commitArrays(
        arrays.filter((_, i) => i !== safeSelectedArray),
        true,
      );
      onSelectArray(Math.max(0, safeSelectedArray - 1));
    }
  };

  const canDeleteActive =
    !disabled &&
    ((activeKind === "source" && cfg.sources.length > 1) ||
      (activeKind === "array" && arrays.length > 1));

  const setArrayShape = (shape: "linear" | "concave" | "convex") => {
    const target = arrays[safeSelectedArray];
    if (!target || disabled) return;
    if (shape === "linear") {
      updateArray(safeSelectedArray, {
        shape: undefined,
        radius_m: undefined,
        element_xz_m: undefined,
      });
    } else {
      const minRadius = Math.max(
        0.015,
        ((target.elements - 1) * target.pitch_m) / Math.PI + 0.002,
      );
      updateArray(safeSelectedArray, {
        shape,
        radius_m: Math.max(target.radius_m ?? minRadius, minRadius),
        element_xz_m: undefined,
      });
    }
  };

  const clip = useId().replace(/:/g, "");
  const scaleBarMm = equalAxes ? chooseScaleBarMm(unitX) : 0;
  const scaleBarPx = scaleBarMm * unitX;
  const measurement = measureSeg
    ? measureAcousticSegment(
        measureSeg.x1,
        measureSeg.z1,
        measureSeg.x2,
        measureSeg.z2,
        cfg.sound_speed_m_s,
      )
    : null;

  // Live ghost preview geometry for Place Transducer (T) tool
  const ghostArrayPreview = useMemo(() => {
    if (tool !== "array" || !hoverWorld || !canAddArray) return null;
    const ghost = placeArrayAt(
      cfg,
      hoverWorld[0],
      hoverWorld[1],
      0,
      placeAngleOverride ?? undefined,
      snapMm,
    );
    if (!ghost) return null;
    const { tx, tz, nx, nz } = arrayOrientationVectors(ghost.angle_deg);
    const pts = localElements(ghost).map(([u, v]): [number, number] => [
      (ghost.x_m + u * tx + v * nx) * 1000,
      (ghost.z_m + u * tz + v * nz) * 1000,
    ]);
    return { ghost, pts, nx, nz };
  }, [tool, hoverWorld, canAddArray, cfg, placeAngleOverride, snapMm]);

  const roiCxMm = (roiBox.x0 + roiBox.x1) / 2;
  const roiCzMm = (roiBox.z0 + roiBox.z1) / 2;
  const roiWidthMm = roiBox.x1 - roiBox.x0;
  const roiDepthMm = roiBox.z1 - roiBox.z0;

  const canvasCursorClass =
    tool === "pan"
      ? "pan-cursor"
      : tool === "source" ||
          tool === "array" ||
          tool === "roi" ||
          tool === "measure"
        ? "inspect-cursor"
        : "scene-cad-svg";

  const selectedArrayObj = arrays[safeSelectedArray];

  return (
    <section className="plot-panel scene-plot">
      <header className="plot-heading scene-cad-header">
        <div className="scene-cad-actions">
          <span>Scene geometry</span>
          <div className="scene-quick-insert" role="group" aria-label="Quick insert">
            <button
              type="button"
              className="cad-insert-btn"
              disabled={!canAddSource}
              title="Add a microbubble / source inside the ROI"
              onClick={handleQuickAddSource}
            >
              <MicrobubbleIcon size={13} />
              + {cfg.bubble ? "Microbubble" : "Source"}
            </button>
            <button
              type="button"
              className="cad-insert-btn"
              disabled={!canAddArray}
              title="Add a proportionally matched receive transducer around the ROI"
              onClick={() => handleQuickAddArray(0)}
            >
              <TransducerIcon size={13} />
              + Array
            </button>
          </div>
          {/* Adaptive context controls */}
          {measurement ? (
            <div className="cad-context-pill" role="status">
              <span>
                d {measurement.distanceMm.toFixed(2)} mm · TOF{" "}
                {measurement.tofUs.toFixed(2)} µs
              </span>
              <button
                type="button"
                aria-label="Clear measurement"
                onClick={() => setMeasureSeg(null)}
              >
                <X size={11} />
              </button>
            </div>
          ) : activeKind === "roi" ? (
            <div className="cad-context-group" role="group" aria-label="ROI quick actions">
              <button
                type="button"
                disabled={disabled}
                title="Fit reconstruction ROI around all sources"
                onClick={() => onChange(applyRoiBoxMm(cfg, fitRoiToSources(cfg)))}
              >
                <Scan size={11} />
                Fit ROI
              </button>
              <span className="cad-context-meta">
                {roiWidthMm.toFixed(1)} × {roiDepthMm.toFixed(1)} mm
              </span>
            </div>
          ) : activeKind === "array" && selectedArrayObj ? (
            <div className="cad-context-group" role="group" aria-label="Selected array quick controls">
              {(["linear", "concave", "convex"] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  disabled={disabled}
                  aria-pressed={(selectedArrayObj.shape ?? "linear") === shape}
                  onClick={() => setArrayShape(shape)}
                >
                  {shape[0].toUpperCase() + shape.slice(1)}
                </button>
              ))}
              <button
                type="button"
                disabled={disabled}
                title="Aim selected transducer directly at the ROI centre"
                onClick={() =>
                  updateArray(safeSelectedArray, {
                    angle_deg: aimAngleAtPoint(
                      selectedArrayObj.x_m,
                      selectedArrayObj.z_m,
                      roiCxMm / 1000,
                      roiCzMm / 1000,
                    ),
                  })
                }
              >
                <Compass size={11} />
                Aim
              </button>
              <button
                type="button"
                disabled={!canAddArray}
                title="Duplicate selected transducer"
                onClick={() => handleQuickAddArray(safeSelectedArray)}
              >
                <Copy size={11} />
              </button>
            </div>
          ) : null}
        </div>
        <div className="scene-cad-right">
          <label
            className="cad-snap-select"
            title="Apply an experimental PAM receive array rig around the ROI"
          >
            <TransducerIcon size={11} />
            <select
              aria-label="Array rig preset"
              disabled={disabled}
              value=""
              onChange={(e) => {
                const preset = e.target.value as RigPresetId | "";
                if (!preset) return;
                onChange(buildArrayRigPreset(cfg, preset));
                onSelectArray(0);
                setActiveKind("array");
              }}
            >
              <option value="" disabled>
                Rig preset…
              </option>
              {(Object.keys(RIG_PRESET_LABELS) as RigPresetId[]).map((id) => (
                <option key={id} value={id}>
                  {RIG_PRESET_LABELS[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="cad-snap-select" title="Snap coordinates to grid">
            <Magnet size={11} />
            <select
              aria-label="Scene snap grid"
              value={snapMm}
              onChange={(e) => setSnapMm(Number(e.target.value))}
            >
              <option value={0}>Free</option>
              <option value={0.5}>0.5 mm</option>
              <option value={1}>1 mm</option>
              <option value={2}>2 mm</option>
            </select>
          </label>
          <div
            className="plot-tools"
            role="group"
            aria-label="Scene layer and viewport tools"
          >
            <button
              type="button"
              aria-label="Toggle acoustic beam cones"
              title="Show/hide transducer receive coverage cones"
              aria-pressed={showBeams}
              onClick={() => setShowBeams((v) => !v)}
            >
              <BeamConeIcon size={13} />
            </button>
            <button
              type="button"
              aria-label="Toggle coordinate grid"
              title="Show/hide engineering grid"
              aria-pressed={showGrid}
              onClick={() => setShowGrid((v) => !v)}
            >
              <Grid3X3 size={13} />
            </button>
            <button
              type="button"
              aria-label="Fit ROI to sources"
              title="Auto-fit Reconstruction ROI around placed microbubbles"
              disabled={disabled}
              onClick={() => {
                setActiveKind("roi");
                onChange(applyRoiBoxMm(cfg, fitRoiToSources(cfg)));
              }}
            >
              <Scan size={13} />
            </button>
            <button
              type="button"
              className="cad-scale-btn"
              aria-label="Equal axis scale"
              title="True 1:1 physical aspect ratio"
              aria-pressed={equalAxes}
              onClick={() => setEqualAxes(!equalAxes)}
            >
              1:1
            </button>
            <button
              type="button"
              aria-label="Zoom in scene"
              title="Zoom in"
              onClick={() => setZoom((v) => Math.min(8, v * 1.35))}
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              aria-label="Zoom out scene"
              title="Zoom out"
              onClick={() => setZoom((v) => Math.max(0.35, v / 1.35))}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              aria-label="Fit scene"
              title="Fit all geometry"
              onClick={() => {
                setZoom(1);
                setPanOffset({ x: 0, y: 0 });
              }}
            >
              <Maximize2 size={13} />
            </button>
          </div>
        </div>
      </header>

      <div className="scene-canvas-shell">
        {/* Left Vertical CAD Tool Rail (COMSOL / Inventor / Paint Studio style) */}
        <aside
          className="cad-tool-rail"
          role="toolbar"
          aria-orientation="vertical"
          aria-label="Scene CAD tools"
        >
          <button
            type="button"
            aria-label="Select and move tool"
            title="Select, move & resize (V)"
            aria-pressed={tool === "select"}
            onClick={() => setTool("select")}
          >
            <MousePointer2 size={15} />
          </button>
          <button
            type="button"
            aria-label="Place microbubble tool"
            title="Click canvas to place microbubble / source (B)"
            aria-pressed={tool === "source"}
            disabled={!canAddSource}
            onClick={() => setTool(tool === "source" ? "select" : "source")}
          >
            <MicrobubbleIcon size={16} />
          </button>
          <button
            type="button"
            aria-label="Place transducer tool"
            title="Click canvas to place ultrasound transducer (T · [ / ] rotates)"
            aria-pressed={tool === "array"}
            disabled={!canAddArray}
            onClick={() => {
              setPlaceAngleOverride(null);
              setTool(tool === "array" ? "select" : "array");
            }}
          >
            <TransducerIcon size={16} />
          </button>
          <button
            type="button"
            aria-label="Draw ROI tool"
            title="Drag on canvas to draw/resize Reconstruction ROI (R)"
            aria-pressed={tool === "roi"}
            disabled={disabled}
            onClick={() => setTool(tool === "roi" ? "select" : "roi")}
          >
            <RoiFrameIcon size={16} />
          </button>
          <button
            type="button"
            aria-label="Measure distance and TOF tool"
            title="Measure distance (mm) & acoustic time-of-flight (µs) (M)"
            aria-pressed={tool === "measure"}
            onClick={() => setTool(tool === "measure" ? "select" : "measure")}
          >
            <CaliperIcon size={15} />
          </button>
          <button
            type="button"
            aria-label="Pan scene"
            title="Pan canvas (H or middle-drag)"
            aria-pressed={tool === "pan"}
            onClick={() => setTool(tool === "pan" ? "select" : "pan")}
          >
            <Hand size={14} />
          </button>
          <div className="cad-rail-spacer" />
          <button
            type="button"
            className="cad-rail-danger"
            aria-label="Delete selected item"
            title="Delete selected microbubble or transducer"
            disabled={!canDeleteActive}
            onClick={handleDeleteActive}
          >
            <Trash2 size={14} />
          </button>
        </aside>

        {/* Main Interactive SVG CAD Viewport */}
        <div className="plot-body" ref={ref}>
          <svg
            ref={svg}
            width="100%"
            height="100%"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Scene geometry with receive array and passive sources"
            className={canvasCursorClass}
            onContextMenu={(event) => {
              if (tool !== "select") {
                event.preventDefault();
                setTool("select");
                setRoiDraft(null);
              }
            }}
            onPointerDown={(event) => {
              const r = event.currentTarget.getBoundingClientRect();
              const mx = invX(event.clientX - r.left);
              const mz = invY(event.clientY - r.top);

              if (event.button === 1 || (tool === "pan" && event.button === 0)) {
                event.preventDefault();
                panDragRef.current = {
                  clientX: event.clientX,
                  clientY: event.clientY,
                  ox: panOffset.x,
                  oy: panOffset.y,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
              }
              if (event.button !== 0) return;

              if (tool === "source" && canAddSource) {
                const placed = placeSourceAt(
                  cfg,
                  mx,
                  mz,
                  safeSelectedSource,
                  snapMm,
                );
                if (placed) {
                  onChange({ ...cfg, sources: [...cfg.sources, placed] });
                  onSelectSource(cfg.sources.length);
                  setActiveKind("source");
                }
                return;
              }

              if (tool === "array" && canAddArray) {
                const placed = placeArrayAt(
                  cfg,
                  mx,
                  mz,
                  0,
                  placeAngleOverride ?? undefined,
                  snapMm,
                );
                if (placed) {
                  commitArrays([...arrays, placed], true);
                  onSelectArray(arrays.length);
                  setActiveKind("array");
                  setPlaceAngleOverride(null);
                }
                return;
              }

              if (tool === "roi" && !disabled) {
                frozenBounds.current = activeBounds;
                const sx = snapMillimeters(mx, snapMm);
                const sz = snapMillimeters(mz, snapMm);
                roiDrawRef.current = { x0: sx, z0: sz };
                setRoiDraft({ x0: sx, z0: sz, x1: sx, z1: sz });
                setActiveKind("roi");
                onGestureStart();
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
              }

              if (tool === "measure") {
                const sx = snapMillimeters(mx, snapMm);
                const sz = snapMillimeters(mz, snapMm);
                measureDrawRef.current = { x1: sx, z1: sz };
                setMeasureSeg({ x1: sx, z1: sz, x2: sx, z2: sz });
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
              }
            }}
            onPointerMove={(event) => {
              const r = event.currentTarget.getBoundingClientRect();
              const pxVal = event.clientX - r.left;
              const pyVal = event.clientY - r.top;
              const mx = invX(pxVal);
              const mz = invY(pyVal);
              onCursor?.({ x: mx, y: mz });

              if (tool === "source" || tool === "array") {
                setHoverWorld([
                  snapMillimeters(mx, snapMm),
                  snapMillimeters(mz, snapMm),
                ]);
              }

              if (panDragRef.current) {
                const p = panDragRef.current;
                setPanOffset({
                  x: p.ox - (event.clientX - p.clientX) / unitX,
                  y: p.oy - (event.clientY - p.clientY) / unitY,
                });
                return;
              }

              if (measureDrawRef.current) {
                const start = measureDrawRef.current;
                const sx = snapMillimeters(mx, snapMm);
                const sz = snapMillimeters(mz, snapMm);
                setMeasureSeg({ x1: start.x1, z1: start.z1, x2: sx, z2: sz });
                const m = measureAcousticSegment(
                  start.x1,
                  start.z1,
                  sx,
                  sz,
                  cfg.sound_speed_m_s,
                );
                setHud(
                  `d ${m.distanceMm.toFixed(2)} mm · TOF ${m.tofUs.toFixed(2)} µs`,
                );
                return;
              }

              if (roiDrawRef.current && !disabled) {
                const start = roiDrawRef.current;
                const sx = snapMillimeters(mx, snapMm);
                const sz = snapMillimeters(mz, snapMm);
                setRoiDraft({ x0: start.x0, z0: start.z0, x1: sx, z1: sz });
                const preview = createRoiFromCorners(
                  start.x0,
                  start.z0,
                  sx,
                  sz,
                  snapMm,
                );
                if (preview) {
                  setHud(
                    `ROI · ${(preview.x1 - preview.x0).toFixed(1)} × ${(preview.z1 - preview.z0).toFixed(1)} mm`,
                  );
                }
                return;
              }

              if (roiResizeRef.current && !disabled) {
                const { handle, startBox } = roiResizeRef.current;
                const nextBox = resizeRoiByHandle(
                  startBox,
                  handle,
                  mx,
                  mz,
                  snapMm,
                );
                onChange(applyRoiBoxMm(cfg, nextBox));
                setHud(
                  `ROI · ${(nextBox.x1 - nextBox.x0).toFixed(1)} × ${(nextBox.z1 - nextBox.z0).toFixed(1)} mm`,
                );
                return;
              }

              if (roiMoveRef.current && !disabled) {
                const { startX, startZ, startBox } = roiMoveRef.current;
                const nextBox = moveRoiBox(
                  startBox,
                  mx - startX,
                  mz - startZ,
                  snapMm,
                );
                onChange(applyRoiBoxMm(cfg, nextBox));
                setHud(
                  `ROI · x [${nextBox.x0.toFixed(1)}, ${nextBox.x1.toFixed(1)}] · z [${nextBox.z0.toFixed(1)}, ${nextBox.z1.toFixed(1)}] mm`,
                );
                return;
              }

              if (dragSourceRef.current !== null && !disabled) {
                const sx = snapMillimeters(mx, snapMm);
                const sz = snapMillimeters(mz, snapMm);
                const [cxMm, czMm] = moveSource(dragSourceRef.current, sx, sz);
                setHud(
                  `S${dragSourceRef.current + 1} · x ${cxMm.toFixed(2)} mm · z ${czMm.toFixed(2)} mm`,
                );
                return;
              }

              if (rotateArrayRef.current !== null && !disabled) {
                const idx = rotateArrayRef.current.index;
                const target = arrays[idx];
                if (target) {
                  const rawAngle = aimAngleAtPoint(
                    target.x_m,
                    target.z_m,
                    mx / 1000,
                    mz / 1000,
                  );
                  const step = event.shiftKey || snapMm > 0 ? 5 : 1;
                  const snapped = normalizeAngleDeg(
                    Math.round(rawAngle / step) * step,
                  );
                  updateArray(idx, { angle_deg: snapped });
                  setHud(`${target.name} · angle ${snapped.toFixed(1)}°`);
                }
                return;
              }

              if (stretchArrayRef.current !== null && !disabled) {
                const idx = stretchArrayRef.current.index;
                const target = arrays[idx];
                if (target) {
                  const { tx, tz } = arrayOrientationVectors(target.angle_deg);
                  const dxM = mx / 1000 - target.x_m;
                  const dzM = mz / 1000 - target.z_m;
                  const projHalf = Math.abs(dxM * tx + dzM * tz);
                  const resized = resizeArrayPitchFromHalfSpan(target, projHalf);
                  updateArray(idx, { pitch_m: resized.pitch_m });
                  setHud(
                    `${target.name} · aperture ${(arrayApertureMeters(resized) * 1000).toFixed(2)} mm (pitch ${(resized.pitch_m * 1000).toFixed(3)} mm)`,
                  );
                }
                return;
              }

              if (dragArrayRef.current !== null && !disabled) {
                const idx = dragArrayRef.current.index;
                const rawX = snapMillimeters(mx - dragArrayRef.current.dx, snapMm);
                const rawZ = snapMillimeters(mz - dragArrayRef.current.dz, snapMm);
                const [x_m, z_m] = clampArrayPose(rawX / 1000, rawZ / 1000);
                updateArray(idx, { x_m, z_m });
                const target = arrays[idx];
                setHud(
                  `${target?.name ?? `Array ${idx + 1}`} · x ${(x_m * 1000).toFixed(2)} mm · z ${(z_m * 1000).toFixed(2)} mm`,
                );
              }
            }}
            onPointerUp={(event) => {
              if (roiDrawRef.current && roiDraft && !disabled) {
                const created = createRoiFromCorners(
                  roiDraft.x0,
                  roiDraft.z0,
                  roiDraft.x1,
                  roiDraft.z1,
                  snapMm,
                );
                if (created) onChange(applyRoiBoxMm(cfg, created));
                setRoiDraft(null);
              }
              const wasEditing =
                dragSourceRef.current !== null ||
                dragArrayRef.current !== null ||
                rotateArrayRef.current !== null ||
                stretchArrayRef.current !== null ||
                roiResizeRef.current !== null ||
                roiMoveRef.current !== null ||
                roiDrawRef.current !== null;

              dragSourceRef.current = null;
              dragArrayRef.current = null;
              rotateArrayRef.current = null;
              stretchArrayRef.current = null;
              roiResizeRef.current = null;
              roiMoveRef.current = null;
              roiDrawRef.current = null;
              measureDrawRef.current = null;
              panDragRef.current = null;
              frozenBounds.current = null;
              setHud(null);
              if (wasEditing) onGestureEnd();
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerLeave={() => {
              if (!panDragRef.current) setHoverWorld(null);
            }}
            onPointerCancel={() => {
              dragSourceRef.current = null;
              dragArrayRef.current = null;
              rotateArrayRef.current = null;
              stretchArrayRef.current = null;
              roiResizeRef.current = null;
              roiMoveRef.current = null;
              roiDrawRef.current = null;
              measureDrawRef.current = null;
              panDragRef.current = null;
              frozenBounds.current = null;
              setRoiDraft(null);
              setHud(null);
              onGestureEnd();
            }}
          >
            <defs>
              <clipPath id={clip}>
                <rect x={left} y={top} width={w} height={h} />
              </clipPath>
              <radialGradient id={`${clip}-bubble`} cx="35%" cy="32%" r="65%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                <stop offset="45%" stopColor="#38bdf8" stopOpacity="0.42" />
                <stop offset="100%" stopColor="#0284c7" stopOpacity="0.16" />
              </radialGradient>
              <radialGradient id={`${clip}-bubble-sel`} cx="35%" cy="32%" r="65%">
                <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.98" />
                <stop offset="50%" stopColor="#fbbf24" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#d97706" stopOpacity="0.2" />
              </radialGradient>
            </defs>

            <rect x={left} y={top} width={w} height={h} className="axis-paper" />

            {/* Coordinate grid & datum axes */}
            {ticks(xrange[0], xrange[1], 8).map((v) => (
              <g key={`x-${v}`}>
                {showGrid ? (
                  <line
                    x1={x(v)}
                    x2={x(v)}
                    y1={top}
                    y2={top + h}
                    className={Math.abs(v) < 1e-6 ? "axis-datum" : "axis-grid"}
                  />
                ) : null}
                <text x={x(v)} y={top + h + 15} textAnchor="middle">
                  {tickLabel(v, xrange[1] - xrange[0])}
                </text>
              </g>
            ))}
            {ticks(yrange[0], yrange[1], 7).map((v) => (
              <g key={`y-${v}`}>
                {showGrid ? (
                  <line
                    x1={left}
                    x2={left + w}
                    y1={y(v)}
                    y2={y(v)}
                    className={Math.abs(v) < 1e-6 ? "axis-datum" : "axis-grid"}
                  />
                ) : null}
                <text x={left - 7} y={y(v) + 3.5} textAnchor="end">
                  {tickLabel(v, yrange[1] - yrange[0])}
                </text>
              </g>
            ))}

            <g clipPath={`url(#${clip})`}>
              {/* Soft acoustic receive coverage fans (FOV layer) */}
              {showBeams
                ? arrays.map((a, i) => {
                    const offset = arrays
                      .slice(0, i)
                      .reduce((sum, item) => sum + item.elements, 0);
                    const positions = elements.slice(offset, offset + a.elements);
                    if (positions.length < 2) return null;
                    const { nx, nz } = arrayOrientationVectors(a.angle_deg);
                    const firstPt = positions[0];
                    const lastPt = positions[positions.length - 1];
                    const reachM = Math.max(
                      0.032,
                      Math.hypot(
                        roiCxMm / 1000 - a.x_m,
                        roiCzMm / 1000 - a.z_m,
                      ) * 1.15,
                    );
                    const spreadM = reachM * 0.24;
                    const { tx, tz } = arrayOrientationVectors(a.angle_deg);
                    const far1X = firstPt[0] + nx * reachM - tx * spreadM;
                    const far1Z = firstPt[1] + nz * reachM - tz * spreadM;
                    const far2X = lastPt[0] + nx * reachM + tx * spreadM;
                    const far2Z = lastPt[1] + nz * reachM + tz * spreadM;
                    const isSel = activeKind === "array" && safeSelectedArray === i;
                    return (
                      <polygon
                        key={`beam-${i}`}
                        className={isSel ? "acoustic-fov selected" : "acoustic-fov"}
                        points={`${x(firstPt[0] * 1000)},${y(firstPt[1] * 1000)} ${x(far1X * 1000)},${y(far1Z * 1000)} ${x(far2X * 1000)},${y(far2Z * 1000)} ${x(lastPt[0] * 1000)},${y(lastPt[1] * 1000)}`}
                        pointerEvents="none"
                      />
                    );
                  })
                : null}

              {/* Interactive Reconstruction ROI (Moveable + 8 Resizable Handles) */}
              {(() => {
                const rx0 = x(roiBox.x0);
                const rz0 = y(roiBox.z0);
                const rw = Math.max(2, (roiBox.x1 - roiBox.x0) * unitX);
                const rh = Math.max(2, (roiBox.z1 - roiBox.z0) * unitY);
                const roiActive = activeKind === "roi";
                return (
                  <g className={roiActive ? "roi-group selected" : "roi-group"}>
                    <rect
                      x={rx0}
                      y={rz0}
                      width={rw}
                      height={rh}
                      rx="2"
                      className="roi-outline"
                      onPointerDown={(event) => {
                        if (tool !== "select" || disabled || event.button !== 0)
                          return;
                        event.stopPropagation();
                        setActiveKind("roi");
                        const bounds = svg.current!.getBoundingClientRect();
                        frozenBounds.current = activeBounds;
                        roiMoveRef.current = {
                          startX: invX(event.clientX - bounds.left),
                          startZ: invY(event.clientY - bounds.top),
                          startBox: roiBox,
                        };
                        onGestureStart();
                        svg.current?.setPointerCapture(event.pointerId);
                      }}
                    />
                    <text
                      x={rx0 + rw / 2}
                      y={rz0 + 12}
                      textAnchor="middle"
                      className="roi-label"
                      pointerEvents="none"
                    >
                      ROI {cfg.grid_n}²
                    </text>
                    {rw > 56 && rh > 34 ? (
                      <text
                        x={rx0 + rw / 2}
                        y={rz0 + rh - 5}
                        textAnchor="middle"
                        className="roi-dims"
                        pointerEvents="none"
                      >
                        {roiWidthMm.toFixed(1)} × {roiDepthMm.toFixed(1)} mm
                      </text>
                    ) : null}
                    {/* 8 Precision CAD ROI Resize Handles */}
                    {tool === "select" && !disabled
                      ? ROI_HANDLES.map((hDef) => {
                          const hx = x(hDef.fx(roiBox));
                          const hz = y(hDef.fz(roiBox));
                          return (
                            <rect
                              key={hDef.id}
                              role="button"
                              aria-label={`Resize ROI ${hDef.label}`}
                              x={hx - 3.5}
                              y={hz - 3.5}
                              width="7"
                              height="7"
                              rx="1.5"
                              className="roi-handle"
                              style={{ cursor: hDef.cursor }}
                              onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                event.stopPropagation();
                                setActiveKind("roi");
                                frozenBounds.current = activeBounds;
                                roiResizeRef.current = {
                                  handle: hDef.id,
                                  startBox: roiBox,
                                };
                                onGestureStart();
                                svg.current?.setPointerCapture(event.pointerId);
                              }}
                            >
                              <title>Drag to resize ROI ({hDef.label})</title>
                            </rect>
                          );
                        })
                      : null}
                  </g>
                );
              })()}

              {/* Live Marquee Preview for Draw ROI (R) tool */}
              {roiDraft ? (
                <rect
                  x={x(Math.min(roiDraft.x0, roiDraft.x1))}
                  y={y(Math.min(roiDraft.z0, roiDraft.z1))}
                  width={Math.abs(roiDraft.x1 - roiDraft.x0) * unitX}
                  height={Math.abs(roiDraft.z1 - roiDraft.z0) * unitY}
                  className="roi-marquee"
                  pointerEvents="none"
                />
              ) : null}

              {/* Illustrated Ultrasound Transducer Receive Arrays */}
              {arrays.map((a, i) => {
                const offset = arrays
                  .slice(0, i)
                  .reduce((sum, item) => sum + item.elements, 0);
                const positions = elements.slice(offset, offset + a.elements);
                const isSelected = safeSelectedArray === i;
                const { nx, nz, bx, bz } = arrayOrientationVectors(a.angle_deg);

                const rawFaceDx = nx * unitX;
                const rawFaceDy = nz * unitY;
                const faceNorm = Math.hypot(rawFaceDx, rawFaceDy) || 1;
                const fux = rawFaceDx / faceNorm;
                const fuy = rawFaceDy / faceNorm;

                const rawBackDx = bx * unitX;
                const rawBackDy = bz * unitY;
                const backNorm = Math.hypot(rawBackDx, rawBackDy) || 1;
                const bux = rawBackDx / backNorm;
                const buy = rawBackDy / backNorm;

                const screenPts = positions.map(
                  ([u, v]): [number, number] => [x(u * 1000), y(v * 1000)],
                );
                const profile = screenPts
                  .map(([sx, sy]) => `${sx.toFixed(1)},${sy.toFixed(1)}`)
                  .join(" ");

                // Illustrated stepped transducer probe casing behind active elements
                const housingDepth = 8;
                const housingPoly =
                  a.shape !== "custom" && screenPts.length >= 2
                    ? [
                        ...screenPts.map(
                          ([sx, sy]) => `${sx.toFixed(1)},${sy.toFixed(1)}`,
                        ),
                        ...[...screenPts]
                          .reverse()
                          .map(
                            ([sx, sy]) =>
                              `${(sx + bux * housingDepth).toFixed(1)},${(sy + buy * housingDepth).toFixed(1)}`,
                          ),
                      ].join(" ")
                    : "";

                const cxPx = x(a.x_m * 1000);
                const cyPx = y(a.z_m * 1000);
                // Ergonomic cable strain-relief tail behind center of probe housing
                const tailStartX = cxPx + bux * housingDepth;
                const tailStartY = cyPx + buy * housingDepth;
                const tailEndX = cxPx + bux * (housingDepth + 5.5);
                const tailEndY = cyPx + buy * (housingDepth + 5.5);

                const stride =
                  positions.length > 128
                    ? Math.ceil(positions.length / 96)
                    : 1;
                const approxPitchPx =
                  screenPts.length >= 2
                    ? Math.hypot(
                        screenPts[1][0] - screenPts[0][0],
                        screenPts[1][1] - screenPts[0][1],
                      )
                    : 4;
                const elemWidth = Math.max(
                  1.6,
                  Math.min(4.6, approxPitchPx * 0.68),
                );

                const shortTag = `A${i + 1}`;
                const badgeLabel = isSelected
                  ? `${shortTag} · ${a.angle_deg}°`
                  : shortTag;
                const badgeW = isSelected
                  ? Math.max(54, badgeLabel.length * 6.2 + 14)
                  : Math.max(26, badgeLabel.length * 6.2 + 14);
                const badgeH = 15;
                const labelOffset = 21;
                let rawLx = cxPx + bux * labelOffset;
                let rawLy = cyPx + buy * labelOffset;
                if (rawLy < top + badgeH / 2 + 4 && screenPts.length >= 2) {
                  const leftMostX = Math.min(...screenPts.map(([sx]) => sx));
                  rawLx = leftMostX - badgeW / 2 - 9;
                  rawLy = cyPx;
                }
                const lx = Math.max(
                  left + badgeW / 2 + 5,
                  Math.min(left + w - badgeW / 2 - 5, rawLx),
                );
                const ly = Math.max(
                  top + badgeH / 2 + 4,
                  Math.min(top + h - badgeH / 2 - 4, rawLy),
                );

                const arrowLen = isSelected ? 18 : 11;
                const ax = cxPx + fux * arrowLen;
                const ay = cyPx + fuy * arrowLen;
                const rotHandleDist = 27;
                const rxPx = cxPx + fux * rotHandleDist;
                const ryPx = cyPx + fuy * rotHandleDist;

                const firstScreen = screenPts[0];
                const lastScreen = screenPts[screenPts.length - 1];

                return (
                  <g
                    key={i}
                    role="button"
                    tabIndex={0}
                    aria-label={`Select receive array ${i + 1}`}
                    className={
                      isSelected ? "array-symbol selected" : "array-symbol"
                    }
                    onFocus={() => {
                      onSelectArray(i);
                      setActiveKind("array");
                    }}
                    onPointerDown={(event) => {
                      if (tool !== "select" || event.button !== 0) return;
                      event.stopPropagation();
                      onSelectArray(i);
                      setActiveKind("array");
                      if (!disabled) {
                        const bounds = svg.current!.getBoundingClientRect();
                        const mx = invX(event.clientX - bounds.left);
                        const mz = invY(event.clientY - bounds.top);
                        frozenBounds.current = activeBounds;
                        dragArrayRef.current = {
                          index: i,
                          dx: mx - a.x_m * 1000,
                          dz: mz - a.z_m * 1000,
                        };
                        onGestureStart();
                        svg.current?.setPointerCapture(event.pointerId);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (!disabled && event.key.startsWith("Arrow")) {
                        event.preventDefault();
                        const step = (event.shiftKey ? 1 : 0.1) / 1000;
                        const [x_m, z_m] = clampArrayPose(
                          a.x_m +
                            (event.key === "ArrowRight"
                              ? step
                              : event.key === "ArrowLeft"
                                ? -step
                                : 0),
                          a.z_m +
                            (event.key === "ArrowDown"
                              ? step
                              : event.key === "ArrowUp"
                                ? -step
                                : 0),
                        );
                        updateArray(i, { x_m, z_m });
                      }
                    }}
                  >
                    <polyline
                      points={profile}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="20"
                      pointerEvents="stroke"
                      className="array-drag-target"
                    />
                    <line
                      x1={cxPx}
                      y1={cyPx}
                      x2={ax}
                      y2={ay}
                      className="array-normal-vector"
                    />
                    <polygon
                      points={`${ax},${ay} ${ax - fux * 5.5 - fuy * 3},${ay - fuy * 5.5 + fux * 3} ${ax - fux * 5.5 + fuy * 3},${ay - fuy * 5.5 - fux * 3}`}
                      className="array-normal-head"
                    />
                    {housingPoly ? (
                      <>
                        <line
                          x1={tailStartX}
                          y1={tailStartY}
                          x2={tailEndX}
                          y2={tailEndY}
                          className="receiver-cable"
                        />
                        <polygon points={housingPoly} className="receiver-housing" />
                      </>
                    ) : null}
                    {a.shape !== "custom" && (
                      <polyline
                        points={profile}
                        fill="none"
                        className="receiver-line"
                      />
                    )}
                    {screenPts.map(([sx, sy], j) => {
                      if (
                        stride > 1 &&
                        j % stride !== 0 &&
                        j !== screenPts.length - 1
                      )
                        return null;
                      const isDisabled =
                        cfg.active_channels &&
                        !cfg.active_channels.includes(offset + j);
                      if (a.shape === "custom") {
                        return (
                          <circle
                            key={j}
                            cx={sx}
                            cy={sy}
                            r={3.2}
                            className={
                              isDisabled ? "receiver-disabled" : "receiver-mark"
                            }
                          />
                        );
                      }
                      const prev = screenPts[Math.max(0, j - 1)];
                      const next = screenPts[Math.min(screenPts.length - 1, j + 1)];
                      const elemDeg =
                        (Math.atan2(next[1] - prev[1], next[0] - prev[0]) * 180) /
                        Math.PI;
                      return (
                        <rect
                          key={j}
                          x={-elemWidth / 2}
                          y={-1.9}
                          width={elemWidth}
                          height={3.8}
                          rx="0.6"
                          transform={`translate(${sx.toFixed(1)} ${sy.toFixed(1)}) rotate(${elemDeg.toFixed(1)})`}
                          className={
                            isDisabled ? "receiver-disabled" : "receiver-mark"
                          }
                        />
                      );
                    })}

                    {/* Selected array CAD gizmos: rotation handle + aperture stretch handles */}
                    {isSelected && tool === "select" && !disabled ? (
                      <g className="array-cad-gizmo">
                        <circle
                          cx={cxPx}
                          cy={cyPx}
                          r="2.8"
                          className="array-center-dot"
                        />
                        <line
                          x1={ax}
                          y1={ay}
                          x2={rxPx}
                          y2={ryPx}
                          className="rotate-stem"
                        />
                        <g
                          role="button"
                          aria-label={`Rotate receive array ${i + 1}`}
                          className="rotate-handle"
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            frozenBounds.current = activeBounds;
                            rotateArrayRef.current = { index: i };
                            onGestureStart();
                            svg.current?.setPointerCapture(event.pointerId);
                          }}
                        >
                          <title>
                            Drag to rotate {a.name} (Shift: 5° steps)
                          </title>
                          <circle
                            cx={rxPx}
                            cy={ryPx}
                            r="5.5"
                            className="rotate-handle-ring"
                          />
                          <circle
                            cx={rxPx}
                            cy={ryPx}
                            r="2"
                            className="rotate-handle-core"
                          />
                        </g>
                        {a.shape !== "custom" && firstScreen && lastScreen ? (
                          <>
                            {[firstScreen, lastScreen].map(([ex, ey], endIdx) => (
                              <rect
                                key={endIdx}
                                role="button"
                                aria-label={`Resize receive array ${i + 1} aperture`}
                                x={ex - 3.2}
                                y={ey - 3.2}
                                width="6.4"
                                height="6.4"
                                rx="1.2"
                                className="aperture-handle"
                                onPointerDown={(event) => {
                                  event.stopPropagation();
                                  frozenBounds.current = activeBounds;
                                  stretchArrayRef.current = { index: i };
                                  onGestureStart();
                                  svg.current?.setPointerCapture(event.pointerId);
                                }}
                              >
                                <title>
                                  Drag endpoint to stretch {a.name} aperture
                                </title>
                              </rect>
                            ))}
                          </>
                        ) : null}
                      </g>
                    ) : null}

                    <g
                      className="array-badge"
                      transform={`translate(${lx.toFixed(1)} ${ly.toFixed(1)})`}
                    >
                      <rect
                        x={-badgeW / 2}
                        y={-badgeH / 2}
                        width={badgeW}
                        height={badgeH}
                        rx="7.5"
                      />
                      <text x="0" y="3.2" textAnchor="middle">
                        {badgeLabel}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Illustrated Microbubbles / Passive Acoustic Sources */}
              {cfg.sources.map((s, i) => {
                const sx = x(s.x_m * 1000);
                const sy = y(s.z_m * 1000);
                const isSelected = i === safeSelectedSource;
                const bubbleCfg = s.bubble || cfg.bubble;
                const hasCloseRightNeighbor = cfg.sources.some(
                  (other, j) =>
                    j !== i &&
                    x(other.x_m * 1000) > sx &&
                    Math.hypot(
                      x(other.x_m * 1000) - sx,
                      y(other.z_m * 1000) - sy,
                    ) < 52,
                );
                const flipLeft = sx > left + w - 115 || hasCloseRightNeighbor;
                const labelX = flipLeft ? sx - 13 : sx + 13;
                const anchor = flipLeft ? "end" : "start";
                const labelY = isSelected
                  ? sy - 4
                  : sy + (i % 2 === 0 ? -12 : 17);
                const textAnchor = isSelected ? anchor : "middle";
                const textX = isSelected ? labelX : sx;
                const radiusPx = isSelected ? 8.5 : 6.8;
                return (
                  <g
                    key={i}
                    className={isSelected ? "source selected" : "source"}
                    role="button"
                    tabIndex={0}
                    aria-label={`Select source ${i + 1}`}
                    aria-disabled={disabled}
                    onFocus={() => {
                      onSelectSource(i);
                      setActiveKind("source");
                    }}
                    onPointerDown={(event) => {
                      if (tool !== "select" || event.button !== 0) return;
                      event.stopPropagation();
                      onSelectSource(i);
                      setActiveKind("source");
                      if (!disabled) {
                        frozenBounds.current = activeBounds;
                        dragSourceRef.current = i;
                        onGestureStart();
                        svg.current?.setPointerCapture(event.pointerId);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (!disabled && event.key.startsWith("Arrow")) {
                        event.preventDefault();
                        const step = event.shiftKey ? 1 : 0.1;
                        moveSource(
                          i,
                          s.x_m * 1000 +
                            (event.key === "ArrowLeft"
                              ? -step
                              : event.key === "ArrowRight"
                                ? step
                                : 0),
                          s.z_m * 1000 +
                            (event.key === "ArrowUp"
                              ? -step
                              : event.key === "ArrowDown"
                                ? step
                                : 0),
                        );
                      }
                    }}
                  >
                    {/* Acoustic wave ripple rings */}
                    {isSelected ? (
                      <circle
                        cx={sx}
                        cy={sy}
                        r="14"
                        className="source-wave-ring"
                      />
                    ) : null}
                    {/* Illustrated glossy microbubble body */}
                    <circle
                      cx={sx}
                      cy={sy}
                      r={radiusPx}
                      fill={`url(#${clip}-${isSelected ? "bubble-sel" : "bubble"})`}
                      className="source-core-ring"
                    />
                    {/* Specular bubble reflection arc */}
                    <path
                      d={`M${(sx - radiusPx * 0.45).toFixed(1)},${(sy - radiusPx * 0.25).toFixed(1)} A${(radiusPx * 0.55).toFixed(1)},${(radiusPx * 0.55).toFixed(1)} 0 0 1 ${(sx - radiusPx * 0.05).toFixed(1)},${(sy - radiusPx * 0.55).toFixed(1)}`}
                      className="bubble-specular"
                    />
                    {/* Precision coordinate crosshair */}
                    <path
                      d={`M${sx - 4.5},${sy}h9M${sx},${sy - 4.5}v9`}
                      className="source-cross"
                    />
                    <circle
                      cx={sx}
                      cy={sy}
                      r="1.8"
                      className="source-center-dot"
                    />
                    <text
                      x={textX}
                      y={labelY}
                      textAnchor={textAnchor}
                      className="source-tag"
                    >
                      S{i + 1}
                      {isSelected && bubbleCfg
                        ? ` · ${(bubbleCfg.radius_m * 1e6).toFixed(1)} µm`
                        : ""}
                    </text>
                    {isSelected ? (
                      <text
                        className="source-coordinate"
                        x={labelX}
                        y={sy + 9}
                        textAnchor={anchor}
                      >
                        ({(s.x_m * 1000).toFixed(2)}, {(s.z_m * 1000).toFixed(2)}) mm
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {/* Ghost Microbubble Placement Preview (B tool) */}
              {tool === "source" && hoverWorld && canAddSource ? (
                <g className="cad-ghost" pointerEvents="none">
                  <circle cx={x(hoverWorld[0])} cy={y(hoverWorld[1])} r="12" />
                  <circle cx={x(hoverWorld[0])} cy={y(hoverWorld[1])} r="6.5" />
                  <text
                    x={x(hoverWorld[0]) + 14}
                    y={y(hoverWorld[1]) - 3}
                  >
                    + S{cfg.sources.length + 1} ({hoverWorld[0].toFixed(1)},{" "}
                    {hoverWorld[1].toFixed(1)}) mm
                  </text>
                </g>
              ) : null}

              {/* Ghost Ultrasound Transducer Placement Preview (T tool) */}
              {ghostArrayPreview ? (
                <g className="cad-ghost" pointerEvents="none">
                  <polyline
                    points={ghostArrayPreview.pts
                      .map(([u, v]) => `${x(u).toFixed(1)},${y(v).toFixed(1)}`)
                      .join(" ")}
                    strokeWidth="4.5"
                    fill="none"
                  />
                  <line
                    x1={x(ghostArrayPreview.ghost.x_m * 1000)}
                    y1={y(ghostArrayPreview.ghost.z_m * 1000)}
                    x2={
                      x(ghostArrayPreview.ghost.x_m * 1000) +
                      ghostArrayPreview.nx * 20
                    }
                    y2={
                      y(ghostArrayPreview.ghost.z_m * 1000) +
                      ghostArrayPreview.nz * 20
                    }
                    strokeWidth="1.5"
                  />
                  <text
                    x={x(ghostArrayPreview.ghost.x_m * 1000) + 12}
                    y={y(ghostArrayPreview.ghost.z_m * 1000) - 10}
                  >
                    + {ghostArrayPreview.ghost.name} ·{" "}
                    {ghostArrayPreview.ghost.angle_deg}°
                  </text>
                </g>
              ) : null}

              {/* Acoustic Distance & TOF Caliper Overlay (M tool) */}
              {measureSeg && measurement ? (
                <g className="cad-caliper" pointerEvents="none">
                  {/* Subtle dx / dz orthogonal projection lines */}
                  <polyline
                    points={`${x(measureSeg.x1)},${y(measureSeg.z1)} ${x(measureSeg.x2)},${y(measureSeg.z1)} ${x(measureSeg.x2)},${y(measureSeg.z2)}`}
                    className="caliper-guide"
                  />
                  <line
                    x1={x(measureSeg.x1)}
                    y1={y(measureSeg.z1)}
                    x2={x(measureSeg.x2)}
                    y2={y(measureSeg.z2)}
                    className="caliper-line"
                  />
                  <circle
                    cx={x(measureSeg.x1)}
                    cy={y(measureSeg.z1)}
                    r="3.2"
                    className="caliper-dot"
                  />
                  <circle
                    cx={x(measureSeg.x2)}
                    cy={y(measureSeg.z2)}
                    r="3.2"
                    className="caliper-dot"
                  />
                  {(() => {
                    const mxPx = (x(measureSeg.x1) + x(measureSeg.x2)) / 2;
                    const myPx = (y(measureSeg.z1) + y(measureSeg.z2)) / 2 - 12;
                    const label = `${measurement.distanceMm.toFixed(2)} mm · ${measurement.tofUs.toFixed(2)} µs`;
                    const lw = label.length * 6 + 14;
                    return (
                      <g transform={`translate(${mxPx.toFixed(1)}, ${myPx.toFixed(1)})`}>
                        <rect
                          x={-lw / 2}
                          y="-9"
                          width={lw}
                          height="18"
                          rx="4"
                          className="caliper-badge"
                        />
                        <text x="0" y="3.2" textAnchor="middle">
                          {label}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              ) : null}

              {/* Calibrated physical 1:1 scale bar */}
              {equalAxes && scaleBarMm > 0 && w > 180 ? (
                <g
                  className="cad-scale-bar"
                  transform={`translate(${left + 12}, ${top + h - 14})`}
                  pointerEvents="none"
                >
                  <rect
                    x="-6"
                    y="-16"
                    width={scaleBarPx + 12}
                    height="22"
                    rx="4"
                    className="cad-scale-bg"
                  />
                  <path
                    d={`M0,-4 V0 H${scaleBarPx.toFixed(1)} V-4`}
                    className="cad-scale-line"
                  />
                  <text x={scaleBarPx / 2} y="-6" textAnchor="middle">
                    {scaleBarMm} mm (1:1)
                  </text>
                </g>
              ) : null}

              {/* Selected entity telemetry chip (top-left) */}
              {selectedArrayObj && w > 260
                ? (() => {
                    const info =
                      activeKind === "roi"
                        ? `ROI · x [${roiBox.x0.toFixed(1)}, ${roiBox.x1.toFixed(1)}] · z [${roiBox.z0.toFixed(1)}, ${roiBox.z1.toFixed(1)}] mm · ${cfg.grid_n}²`
                        : `${selectedArrayObj.name} · ${selectedArrayObj.elements} ch · ${(arrayApertureMeters(selectedArrayObj) * 1000).toFixed(1)} mm · (${(selectedArrayObj.x_m * 1000).toFixed(1)}, ${(selectedArrayObj.z_m * 1000).toFixed(1)}) mm · ${selectedArrayObj.angle_deg}°`;
                    const charW = 5.85;
                    const maxChipW = Math.max(48, w - 24);
                    const maxChars = Math.max(
                      8,
                      Math.floor((maxChipW - 16) / charW),
                    );
                    const displayInfo =
                      info.length > maxChars
                        ? `${info.slice(0, maxChars - 1)}…`
                        : info;
                    const chipW = Math.min(
                      maxChipW,
                      displayInfo.length * charW + 16,
                    );
                    return (
                      <g
                        className="cad-selection-chip"
                        transform={`translate(${left + 8}, ${top + 8})`}
                        pointerEvents="none"
                      >
                        <rect x="0" y="0" width={chipW} height="18" rx="4" />
                        <text x="8" y="12.2">
                          {displayInfo}
                        </text>
                      </g>
                    );
                  })()
                : null}

              {/* Live CAD drag/resize/rotate HUD */}
              {hud ? (
                <g
                  className="cad-live-hud"
                  transform={`translate(${left + w - 12}, ${top + 16})`}
                  pointerEvents="none"
                >
                  <rect
                    x={-(hud.length * 6.3 + 18)}
                    y="-11"
                    width={hud.length * 6.3 + 18}
                    height="22"
                    rx="5"
                  />
                  <text x="-9" y="3.5" textAnchor="end">
                    {hud}
                  </text>
                </g>
              ) : null}
            </g>

            <rect x={left} y={top} width={w} height={h} className="axis-border" />
            <text
              x={left + w / 2}
              y={height - 7}
              textAnchor="middle"
              className="axis-title"
            >
              Lateral x (mm)
            </text>
            <text
              transform={`translate(14 ${top + h / 2}) rotate(-90)`}
              textAnchor="middle"
              className="axis-title"
            >
              Depth z (mm)
            </text>
          </svg>
        </div>
      </div>

      <footer className="plot-footnote">
        {tool === "source"
          ? "Place Microbubble (B): click anywhere on the canvas to add a source · Esc or right-click returns to Select."
          : tool === "array"
            ? "Place Transducer (T): click anywhere to add an auto-aimed receive array · [ / ] rotates ±15° · Esc returns to Select."
            : tool === "roi"
              ? "Draw ROI (R): click and drag to define a new Reconstruction ROI box · Esc returns to Select."
              : tool === "measure"
                ? `Acoustic Caliper (M): click and drag between any two points to measure distance and TOF (c = ${cfg.sound_speed_m_s} m/s).`
                : `Tools: V Select · B Microbubble · T Transducer · R Draw ROI · M Measure · H Pan. Drag ROI corners, probe ends, or rotation handle. Scale: ${equalAxes ? "true 1:1 physical" : "independent axes"}.`}
      </footer>
    </section>
  );
}
