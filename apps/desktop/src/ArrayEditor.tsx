import { useState } from "react";
import { Compass, Copy, Plus, Trash2 } from "lucide-react";
import { NumericProperty } from "./InstrumentControls";
import {
  MAX_ARRAYS,
  aimAngleAtPoint,
  arrayApertureMeters,
  arrayList,
  createNextArray,
  fitElements,
  localElements,
  maxChannelLimit,
  remainingChannelBudget,
} from "./arrayGeometry";
import type { ArrayModel } from "./arrayGeometry";
import { computeAcousticArrayPhysics } from "./sceneGeometry";
import type { Config } from "../../../packages/contracts";

function CoordinateTable({
  points,
  maximum,
  minimum,
  onApply,
}: {
  points: [number, number][];
  maximum: number;
  minimum: number;
  onApply: (positions: [number, number][]) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  return (
    <div className="geometry-table">
      <label htmlFor="receiver-coordinate-table">Local x, z (mm)</label>
      <textarea
        id="receiver-coordinate-table"
        spellCheck={false}
        rows={6}
        value={
          draft ??
          points
            .map((pair) =>
              pair.map((x) => Number((x * 1000).toFixed(6))).join(", "),
            )
            .join("\n")
        }
        onChange={(event) => {
          setDraft(event.target.value);
          setError("");
        }}
        aria-describedby="receiver-coordinate-help"
      />
      <small id="receiver-coordinate-help">
        Paste one x,z pair per line. Row order is channel order.
      </small>
      {error && (
        <div className="property-validation" role="alert">
          {error}
        </div>
      )}
      <button
        disabled={draft === undefined}
        onClick={() => {
          const lines = (draft ?? "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          if (lines.length < minimum || lines.length > maximum) {
            setError(`Enter ${minimum} to ${maximum} element rows.`);
            return;
          }
          const parsed = lines.map((line) =>
            line.includes(",")
              ? line.split(",").map((field) => field.trim())
              : line.split(/\s+/),
          );
          const invalid = parsed.findIndex(
            (row) =>
              row.length !== 2 ||
              row.some(
                (v) =>
                  !v ||
                  !Number.isFinite(Number(v)) ||
                  Math.abs(Number(v)) > 150,
              ),
          );
          if (invalid !== -1) {
            setError(
              `Row ${invalid + 1} needs two finite coordinates within ±150 mm.`,
            );
            return;
          }
          const coordinates = parsed.map(([x, z]): [number, number] => [
            Number(x) / 1000,
            Number(z) / 1000,
          ]);
          if (
            new Set(
              coordinates.map((p) => p.map((d) => Math.round(d * 1e10)).join()),
            ).size !== coordinates.length
          ) {
            setError("Each channel needs a distinct element position.");
            return;
          }
          onApply(coordinates);
          setDraft(undefined);
        }}
      >
        Apply coordinates
      </button>
    </div>
  );
}

export function ArrayEditor({
  cfg,
  onChange,
  selected = 0,
  onSelect = () => {},
}: {
  cfg: Config;
  onChange: (c: Config) => void;
  selected?: number;
  onSelect?: (i: number) => void;
}) {
  const arrays = arrayList(cfg),
    index = Math.min(selected, arrays.length - 1),
    a = arrays[index];
  const channelCap = maxChannelLimit(cfg);
  const usedChannels = arrays.reduce((sum, item) => sum + item.elements, 0);
  const remaining = remainingChannelBudget(cfg, arrays);
  const maxElements = Math.max(
    a.elements,
    channelCap - (usedChannels - a.elements),
  );
  const isCustom = a.shape === "custom";
  const curved = a.radius_m !== undefined;
  const local = localElements(a);
  const fitsCustom = local.every(
    ([x, z]) => Math.abs(x) <= 0.15 && Math.abs(z) <= 0.15,
  );
  const preview = fitElements(local, 180, 42);
  const roiCenterX = (cfg.grid_x_min_m + cfg.grid_x_max_m) / 2;
  const roiCenterZ = (cfg.grid_z_min_m + cfg.grid_z_max_m) / 2;

  const commit = (next: ArrayModel[]) => {
    const channels = next.reduce((sum, item) => sum + item.elements, 0);
    const changed =
      next.length !== arrays.length ||
      next.some((array, i) => array.elements !== arrays[i]?.elements);
    onChange({
      ...cfg,
      arrays: next,
      channels,
      pitch_m: next[0]?.pitch_m ?? cfg.pitch_m,
      active_channels: changed ? null : cfg.active_channels,
      receiver_offsets_m: changed ? undefined : cfg.receiver_offsets_m,
    });
  };

  const edit = (patch: Partial<ArrayModel>) =>
    commit(
      arrays.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  const canAddArray = arrays.length < MAX_ARRAYS && remaining >= 2;
  const maxArrays = Math.min(
    MAX_ARRAYS,
    arrays.length + Math.floor(remaining / 2),
  );

  const addMatchingArray = (templateIdx: number) => {
    const created = createNextArray(cfg, arrays, templateIdx);
    if (!created) return;
    commit([...arrays, created]);
    onSelect(arrays.length);
  };

  const channelOffset = arrays
    .slice(0, index)
    .reduce((sum, item) => sum + item.elements, 0);
  const physics = computeAcousticArrayPhysics(cfg, index, 0);
  const riskLabel =
    physics.gratingLobeRisk === "safe"
      ? "≤ 0.5λ OK"
      : physics.gratingLobeRisk === "marginal"
        ? "Marginal"
        : "Grating lobes";
  const riskStyle =
    physics.gratingLobeRisk === "safe"
      ? {
          color: "var(--success)",
          background: "var(--success-bg)",
          borderColor: "var(--success-border)",
        }
      : physics.gratingLobeRisk === "marginal"
        ? {
            color: "var(--warning)",
            background: "var(--warning-bg)",
            borderColor: "var(--warning-border)",
          }
        : {
            color: "var(--error)",
            background: "var(--error-bg)",
            borderColor: "var(--error-border)",
          };

  return (
    <div className="array-editor">
      <NumericProperty
        label="Number of arrays"
        value={arrays.length}
        min={1}
        max={maxArrays}
        step={1}
        onChange={(v) => {
          if (!Number.isInteger(v) || v < 1 || v > maxArrays) return;
          const next = arrays.slice(0, v);
          while (next.length < v) {
            const created = createNextArray(cfg, next, 0);
            if (!created) break;
            next.push(created);
          }
          commit(next);
          onSelect(
            v > arrays.length ? next.length - 1 : Math.min(index, next.length - 1),
          );
        }}
      />
      <div className="select-property property-row">
        <label htmlFor="active-array">Receive array</label>
        <select
          id="active-array"
          value={index}
          onChange={(e) => onSelect(Number(e.target.value))}
        >
          {arrays.map((item, i) => (
            <option key={i} value={i}>
              {item.name} · {item.elements} ch ·{" "}
              {(arrayApertureMeters(item) * 1000).toFixed(1)} mm
            </option>
          ))}
        </select>
      </div>
      <div className="property-actions">
        <button
          disabled={!canAddArray}
          title="Add a proportionally matched receive array around the ROI"
          onClick={() => addMatchingArray(0)}
        >
          <Plus size={12} />
          Add array
        </button>
        <button
          disabled={!canAddArray}
          title="Duplicate the selected receive array geometry"
          onClick={() => addMatchingArray(index)}
        >
          <Copy size={12} />
          Duplicate
        </button>
        <button
          disabled={arrays.length === 1}
          onClick={() => {
            commit(arrays.filter((_, i) => i !== index));
            onSelect(Math.max(0, index - 1));
          }}
        >
          <Trash2 size={12} />
          Remove array
        </button>
      </div>
      <div className="select-property property-row">
        <label htmlFor="receive-array-shape">Element layout</label>
        <select
          id="receive-array-shape"
          value={a.shape ?? "linear"}
          onChange={(event) => {
            const shape = event.target.value as ArrayModel["shape"];
            if (shape === "custom") {
              edit({ shape, radius_m: undefined, element_xz_m: local });
            } else {
              const radius_m =
                shape === "linear"
                  ? undefined
                  : (a.radius_m ??
                    Math.max(0.015, ((a.elements - 1) * a.pitch_m) / Math.PI));
              edit({
                shape: shape === "linear" ? undefined : shape,
                radius_m,
                element_xz_m: undefined,
              });
            }
          }}
        >
          <option value="linear">Linear</option>
          <option value="concave">Concave arc</option>
          <option value="convex">Convex arc</option>
          <option value="custom" disabled={!fitsCustom}>
            Custom coordinates
          </option>
        </select>
      </div>
      {!fitsCustom && (
        <p className="property-note">
          Reduce the aperture before converting to custom coordinates (±150 mm
          per axis).
        </p>
      )}
      <div className="geometry-preview">
        <svg
          viewBox="0 0 200 62"
          role="img"
          aria-label={`${a.shape ?? "linear"} receive element layout, local frame`}
        >
          <path className="geometry-axis" d="M10 31H190M100 10V52" />
          <g transform="translate(10 10)">
            {!isCustom && (
              <polyline
                className="geometry-profile"
                points={preview.join(" ")}
              />
            )}
            {preview.map(([x, z], i) => (
              <circle
                className="geometry-element"
                key={i}
                cx={x}
                cy={z}
                r={preview.length > 80 ? 0.9 : 2.1}
              />
            ))}
          </g>
        </svg>
        <span>
          {a.elements} elements · local x–z · CH {channelOffset}–
          {channelOffset + a.elements - 1}
        </span>
      </div>
      {isCustom ? (
        <CoordinateTable
          key={index}
          points={local}
          minimum={arrays.length === 1 ? 4 : 2}
          maximum={maxElements}
          onApply={(element_xz_m) =>
            edit({ element_xz_m, elements: element_xz_m.length })
          }
        />
      ) : (
        <>
          <NumericProperty
            label="Array elements"
            value={a.elements}
            min={arrays.length === 1 ? 4 : 2}
            max={Math.min(
              maxElements,
              curved
                ? Math.floor((Math.PI * a.radius_m!) / a.pitch_m) + 1
                : maxElements,
            )}
            step={1}
            onChange={(v) => edit({ elements: Math.round(v) })}
          />
          <NumericProperty
            label="Array pitch"
            unit="mm"
            value={a.pitch_m * 1000}
            min={0.05}
            max={
              curved
                ? Math.min(2, (Math.PI * a.radius_m! * 1000) / (a.elements - 1))
                : 2
            }
            step={0.05}
            onChange={(v) => edit({ pitch_m: v / 1000 })}
          />
          {curved && (
            <NumericProperty
              label="Arc radius"
              unit="mm"
              value={a.radius_m! * 1000}
              min={Math.max(1, ((a.elements - 1) * a.pitch_m * 1000) / Math.PI)}
              max={1000}
              step={0.1}
              onChange={(v) => edit({ radius_m: v / 1000 })}
            />
          )}
        </>
      )}
      <NumericProperty
        label="Array centre x"
        unit="mm"
        value={a.x_m * 1000}
        min={-100}
        max={100}
        step={0.1}
        onChange={(v) => edit({ x_m: v / 1000 })}
      />
      <NumericProperty
        label="Array centre z"
        unit="mm"
        value={a.z_m * 1000}
        min={-100}
        max={150}
        step={0.1}
        onChange={(v) => edit({ z_m: v / 1000 })}
      />
      <NumericProperty
        label="Array angle"
        unit="°"
        value={a.angle_deg}
        min={-180}
        max={180}
        step={5}
        onChange={(v) => edit({ angle_deg: v })}
      />
      <div className="pose-presets" role="group" aria-label="Quick array orientation">
        {[
          [0, "0°"],
          [90, "90°"],
          [-90, "−90°"],
          [180, "180°"],
        ].map(([deg, label]) => (
          <button
            key={deg}
            type="button"
            aria-pressed={Math.abs(a.angle_deg - Number(deg)) < 0.05}
            onClick={() => edit({ angle_deg: Number(deg) })}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          title="Aim array receive face toward the ROI centre"
          onClick={() =>
            edit({
              angle_deg: aimAngleAtPoint(a.x_m, a.z_m, roiCenterX, roiCenterZ),
            })
          }
        >
          <Compass size={11} />
          Aim ROI
        </button>
      </div>
      <div className="read-property">
        <span>{curved ? "End-to-end chord" : "Local x span"}</span>
        <span>
          {(
            (Math.max(...local.map(([x]) => x)) -
              Math.min(...local.map(([x]) => x))) *
            1000
          ).toFixed(2)}{" "}
          mm
        </span>
      </div>
      {!isCustom && (
        <NumericProperty
          label={curved ? "Array arc length" : "Array aperture"}
          unit="mm"
          value={(a.elements - 1) * a.pitch_m * 1000}
          min={(a.elements - 1) * 0.05}
          max={Math.min(
            (a.elements - 1) * 2,
            curved ? Math.PI * a.radius_m! * 1000 : Infinity,
          )}
          step={0.1}
          onChange={(v) => edit({ pitch_m: v / 1000 / (a.elements - 1) })}
        />
      )}
      <div className="read-property">
        <span>Layout</span>
        <span>
          {arrays.length} {arrays.length === 1 ? "array" : "arrays"} ·{" "}
          {usedChannels}/{channelCap} ch
        </span>
      </div>
      <div
        className="physics-telemetry"
        style={{
          margin: "8px 0 4px",
          padding: "7px 9px",
          border: "1px solid var(--soft-line)",
          borderRadius: "var(--radius-sm)",
          background: "var(--well)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            marginBottom: "4px",
            fontSize: "10.5px",
            fontWeight: 600,
            color: "var(--text-secondary)",
          }}
        >
          <span>Acoustic physics</span>
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: "9.5px",
              fontWeight: 500,
              color: "var(--muted)",
            }}
          >
            c={cfg.sound_speed_m_s} m/s · {(cfg.frequency_hz / 1e6).toFixed(2)} MHz
          </span>
        </div>
        <div className="read-property">
          <span>Wavelength λ</span>
          <span>{physics.wavelengthMm.toFixed(2)} mm</span>
        </div>
        <div className="read-property">
          <span>Pitch / λ</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <span>{physics.pitchOverLambda.toFixed(2)}λ</span>
            <span
              className="physics-risk"
              data-risk={physics.gratingLobeRisk}
              style={{
                ...riskStyle,
                border: "1px solid",
                borderRadius: "99px",
                padding: "0 5px",
                fontSize: "9.5px",
                fontWeight: 600,
                lineHeight: "15px",
              }}
            >
              {riskLabel}
            </span>
          </span>
        </div>
        <div className="read-property">
          <span>Fresnel z_F · F#</span>
          <span>
            {physics.fresnelDistanceMm.toFixed(1)} mm · F# {physics.fNumber.toFixed(2)}
          </span>
        </div>
        <div className="read-property">
          <span>Diffraction Δx × Δz</span>
          <span>
            {physics.lateralResolutionMm.toFixed(2)} ×{" "}
            {physics.axialResolutionMm.toFixed(2)} mm
          </span>
        </div>
        <div
          style={{
            marginTop: "3px",
            fontSize: "9.5px",
            color: "var(--muted)",
            lineHeight: 1.35,
          }}
        >
          Homogeneous medium estimate at d = {physics.targetDistanceMm.toFixed(1)} mm.
        </div>
      </div>
      <p className="property-note">
        Drag any array or its rotation handle in Scene. Positive angle rotates
        toward +z; the arrow indicates the receive facing direction.
      </p>
    </div>
  );
}
