import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

/** Illustrated ultrasound transducer probe with cable, piezo array face, and wave arcs. */
export function TransducerIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {/* Cable strain relief */}
      <path d="M12 2v3" />
      {/* Contoured probe housing */}
      <path d="M8.5 5h7l1.8 4.2c.4.9.7 1.8.7 2.8v1H6v-1c0-1 .3-1.9.7-2.8L8.5 5z" />
      {/* Piezoelectric element bar */}
      <line x1="6" y1="13" x2="18" y2="13" strokeWidth="2.1" />
      <path d="M8.5 13v1.5M12 13v1.5M15.5 13v1.5" strokeWidth="1.4" />
      {/* Acoustic receive wavefront arcs */}
      <path d="M8.5 17.4a5.2 5.2 0 0 0 7 0" opacity="0.85" />
      <path d="M6 20.1a8.8 8.8 0 0 0 12 0" opacity="0.55" />
    </svg>
  );
}

/** Illustrated microbubble cavitation emitter with specular highlight and spherical wave rings. */
export function MicrobubbleIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {/* Outer acoustic radiation ring */}
      <circle
        cx="12"
        cy="12"
        r="9.2"
        strokeDasharray="2.8 2.8"
        strokeWidth="1.25"
        opacity="0.65"
      />
      {/* Lipid/gas microbubble shell */}
      <circle cx="12" cy="12" r="5.2" fill="currentColor" fillOpacity="0.14" />
      {/* Specular bubble highlight */}
      <path d="M9.9 9.8a2.6 2.6 0 0 1 2.2-.9" strokeWidth="1.5" />
      {/* Center pinpoint */}
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Interactive ROI bounding-box resize icon with 4 corner CAD handles. */
export function RoiFrameIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <rect
        x="5"
        y="5"
        width="14"
        height="14"
        rx="1.2"
        strokeDasharray="3 2.2"
      />
      <rect x="3" y="3" width="4" height="4" rx="0.8" fill="currentColor" />
      <rect x="17" y="3" width="4" height="4" rx="0.8" fill="currentColor" />
      <rect x="3" y="17" width="4" height="4" rx="0.8" fill="currentColor" />
      <rect x="17" y="17" width="4" height="4" rx="0.8" fill="currentColor" />
    </svg>
  );
}

/** Distance & acoustic Time-of-Flight (TOF) measurement caliper icon. */
export function CaliperIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <line x1="5" y1="19" x2="19" y2="5" />
      <path d="M4 15l5 5M15 4l5 5" />
      <path d="M9 12l2 2M12 9l2 2" strokeWidth="1.35" opacity="0.75" />
    </svg>
  );
}

/** Acoustic beam / field-of-view cone overlay toggle icon. */
export function BeamConeIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <line x1="7" y1="4" x2="17" y2="4" strokeWidth="2.2" />
      <path
        d="M7 5L3.5 19.5A18 18 0 0 0 20.5 19.5L17 5"
        fill="currentColor"
        fillOpacity="0.14"
      />
      <path d="M6.5 14a11 11 0 0 0 11 0" strokeDasharray="2.5 2.5" opacity="0.7" />
    </svg>
  );
}
