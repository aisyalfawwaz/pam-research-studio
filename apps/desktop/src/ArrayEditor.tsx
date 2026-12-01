import { useState } from "react";
import { NumericProperty } from "./InstrumentControls";
import { arrayList, fitElements, localElements } from "./arrayGeometry";
import type { ArrayModel } from "./arrayGeometry";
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
  const maxElements = 1024 - (cfg.channels - a.elements);
  const isCustom = a.shape === "custom";
  const curved = a.radius_m !== undefined;
  const local = localElements(a);
  const fitsCustom = local.every(
    ([x, z]) => Math.abs(x) <= 0.15 && Math.abs(z) <= 0.15,
  );
  const preview = fitElements(local, 180, 42);
  const commit = (next: ArrayModel[]) => {
    const channels = next.reduce((sum, a) => sum + a.elements, 0);
    const changed =
      next.length !== arrays.length ||
      next.some((array, i) => array.elements !== arrays[i]?.elements);
    onChange({
      ...cfg,
      arrays: next,
      channels,
      active_channels: changed ? null : cfg.active_channels,
      receiver_offsets_m: changed ? undefined : cfg.receiver_offsets_m,
    });
  };
  const edit = (patch: Partial<ArrayModel>) =>
    commit(arrays.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  return (
    <div className="array-editor">
      <NumericProperty
        label="Number of arrays"
        value={arrays.length}
        min={1}
        max={Math.min(8, arrays.length + Math.floor((1024 - cfg.channels) / 8))}
        step={1}
        onChange={(v) => {
          if (!Number.isInteger(v)) return;
          const next = arrays.slice(0, v);
          while (next.length < v)
            next.push({
              name: `Array ${next.length + 1}`,
              elements: 8,
              pitch_m: 0.0003,
              x_m: 0.01,
              z_m: 0.005 + next.length * 0.003,
              angle_deg: 90,
            });
          commit(next);
          onSelect(0);
        }}
      />
      <div className="select-property property-row">
        <label htmlFor="active-array">Receive array</label>
        <select
          id="active-array"
          value={index}
          onChange={(e) => onSelect(Number(e.target.value))}
        >
          {arrays.map((a, i) => (
            <option key={i} value={i}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="property-actions">
        <button
          disabled={arrays.length >= 8 || cfg.channels + 8 > 1024}
          onClick={() => {
            commit([
              ...arrays,
              {
                name: `Array ${arrays.length + 1}`,
                elements: 8,
                pitch_m: 0.0003,
                x_m: 0.01,
                z_m: 0.005 + arrays.length * 0.003,
                angle_deg: 90,
              },
            ]);
            onSelect(arrays.length);
          }}
        >
          Add array
        </button>
        <button
          disabled={arrays.length === 1}
          onClick={() => {
            commit(arrays.filter((_, i) => i !== index));
            onSelect(0);
          }}
        >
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
                r={preview.length > 80 ? 0.8 : 2}
              />
            ))}
          </g>
        </svg>
        <span>{a.elements} elements · local x–z</span>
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
            onChange={(v) => edit({ elements: v })}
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
          {arrays.length} arrays · {cfg.channels} channels
        </span>
      </div>
      <p className="property-note">
        Drag the array in Scene to position it. Positive angle rotates toward
        +z. Concave edges bend toward local +z. The model uses passive point
        receivers, with up to 1024 channels across all arrays.
      </p>
    </div>
  );
}
