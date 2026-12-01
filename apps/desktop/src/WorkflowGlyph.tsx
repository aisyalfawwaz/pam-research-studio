import type { Config } from "../../../packages/contracts";
import type { BlockKind } from "../../../packages/contracts/workflow";
import { fitElements, receiverPositions } from "./arrayGeometry";

export function WorkflowGlyph({
  kind,
  config,
}: {
  kind: BlockKind;
  config: Config | null;
}) {
  if (kind === "probe" || kind === "scene") {
    if (!config)
      return (
        <>
          <path d="M8 27h35" />
          <circle cx="12" cy="27" r="2" />
          <circle cx="25" cy="27" r="2" />
          <circle cx="39" cy="27" r="2" />
        </>
      );
    const receivers = receiverPositions(config);
    const sources =
      kind === "scene"
        ? config.sources.map(({ x_m, z_m }): [number, number] => [x_m, z_m])
        : [];
    const points = fitElements([...receivers, ...sources], 43, 27);
    const stride = Math.ceil(receivers.length / 48);
    return (
      <g transform="translate(4 4)">
        {points
          .slice(0, receivers.length)
          .map(([x, y], i) =>
            i % stride === 0 || i === receivers.length - 1 ? (
              <circle
                key={i}
                cx={x}
                cy={y}
                r="1.4"
                fill="currentColor"
                stroke="none"
              />
            ) : null,
          )}
        {points.slice(receivers.length).map(([x, y], i) => (
          <path key={i} d={`M${x - 2.5} ${y}h5m-2.5 -2.5v5`} />
        ))}
      </g>
    );
  }
  switch (kind) {
    case "drive":
    case "analytic_source":
    case "rf_scope":
      return <path d="M3 18h8l4-2 4 7 4-15 5 21 4-19 4 12 4-6 4 2h5" />;
    case "bubble":
    case "bubble_scope":
      return (
        <>
          <circle cx="25" cy="18" r="7" />
          <circle cx="25" cy="18" r="13" strokeDasharray="2 3" />
          <path d="M25 18h10m-3-3 3 3-3 3" />
        </>
      );
    case "coupler":
      return (
        <>
          <circle cx="13" cy="18" r="7" />
          <path d="M23 18h11m-4-4 4 4-4 4M37 12q8 6 0 12m3-15q12 9 0 18" />
        </>
      );
    case "ct":
      return (
        <>
          <path d="M10 6h29v24H10zM24 4v28M8 18h33" strokeDasharray="2 2" />
          <ellipse cx="24" cy="18" rx="10" ry="8" />
          <path d="M20 15q6-5 9 4t-9 2z" />
        </>
      );
    case "analytic":
    case "jwave":
    case "monopole":
      return (
        <>
          <circle cx="8" cy="18" r="2" fill="currentColor" />
          <path d="M13 12q7 6 0 12m5-17q12 11 0 22m5-26q16 15 0 30M41 8v20m4-19v3m0 4v4m0 4v3" />
        </>
      );
    case "dsp":
      return (
        <>
          <path d="M6 6v22h39M9 25q9 0 11-9l2-7h12l2 7q2 9 9 9" />
          <path d="M22 9v18M34 9v18" strokeDasharray="2 3" />
        </>
      );
    case "reconstruct":
    case "map_scope":
      return (
        <>
          <path
            d="M8 5h35v25H8zM16 5v25m9-25v25m9-25v25M8 13h35M8 22h35"
            opacity=".45"
          />
          <ellipse cx="24" cy="17" rx="9" ry="6" />
          <ellipse cx="24" cy="17" rx="4" ry="3" />
        </>
      );
  }
}
