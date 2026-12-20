import { memo } from "react";
import { hexPoints } from "@/lib/diagram/geometry";
import { HEX_R } from "@/lib/diagram/layout";
import type { PodPhase } from "@curiouserlabs/kube-engine";

interface Props {
  name: string;
  x: number;
  y: number;
  hidden: boolean;
  /** Created after the Blueprint opened: pop in. */
  appear: boolean;
  phase: PodPhase;
  ready: boolean;
  restarts: number;
  color: string;
  label: string;
  pulse: boolean;
  monogram: string;
  hue: string;
  nodeName: string | null;
  image: string;
  reason: string | null;
  /** Another Deployment or Service is spotlighted: fade out. */
  dim: boolean;
  /** This pod belongs to the spotlighted Deployment or Service. */
  lit: boolean;
}

/** Fills where dark monogram text would be hard to read. */
const LIGHT_TEXT: PodPhase[] = ["ImagePullBackOff", "Terminating", "Unknown"];

const HEX = hexPoints(0, 0, HEX_R);
const HALO = hexPoints(0, 0, HEX_R + 5);

/**
 * One pod: a hexagon filled with its phase colour, its Deployment's monogram
 * inside. The outer <g> carries the position (CSS-transitioned, so a pod
 * glides from the scheduling queue to its node); inner groups carry the
 * appear animation and the per-phase loop so the transforms never fight.
 */
export const PodChip = memo(function PodChip(p: Props) {
  const phaseClass = `bp-pod--${p.phase === "Running" && p.ready ? "ready" : p.phase.toLowerCase()}`;
  return (
    <g
      className={`bp-pod ${phaseClass} ${p.pulse ? "bp-pod--pulse" : ""} ${p.hidden ? "bp-pod--hidden" : ""} ${p.appear ? "bp-pod--appear" : ""} ${
        p.dim ? "bp-dim" : ""
      } ${p.lit ? "bp-pod--lit" : ""}`}
      style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
      data-inspect={`pod/${p.name}`}
      tabIndex={p.hidden ? -1 : 0}
      role="img"
      aria-label={`pod ${p.name}: ${p.phase === "Running" ? (p.ready ? "Running, Ready" : "Running, not Ready") : p.phase}${
        p.restarts ? `, ${p.restarts} restarts` : ""
      }, on ${p.nodeName ?? "no node yet"}`}
      aria-describedby="bp-tip"
    >
      <g className="bp-pod__pop">
        <g className="bp-pod__fx">
          <polygon points={HALO} fill={p.color} className="bp-pod__halo" />
          <polygon points={HEX} fill={p.color} stroke={p.hue} className="bp-pod__hex" />
          {p.phase === "ContainerCreating" && <circle r={HEX_R + 4} className="bp-pod__spinner" />}
          <text y={4} textAnchor="middle" className={`bp-pod__mono ${LIGHT_TEXT.includes(p.phase) ? "bp-pod__mono--light" : ""}`}>
            {p.phase === "Unknown" ? "?" : p.monogram}
          </text>
          {p.ready && (
            <g transform={`translate(${HEX_R * 0.78} ${-HEX_R * 0.72})`} className="bp-pod__badge">
              <circle r={5.5} fill="#052e16" stroke="#4ade80" strokeWidth={1.2} />
              <path d="M-2.4,0.2 L-0.6,2 L2.6,-1.8" fill="none" stroke="#4ade80" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
          {p.restarts > 0 && (
            <g transform={`translate(${HEX_R * 0.7} ${HEX_R * 0.78})`} className="bp-pod__badge">
              <rect x={-9.5} y={-6.5} width={p.restarts > 9 ? 23 : 19} height={13} rx={6.5} fill="#450a0a" stroke="#f87171" strokeWidth={1} />
              <text x={p.restarts > 9 ? 2 : 0} y={3.6} textAnchor="middle" className="bp-pod__restarts">
                ↻{p.restarts}
              </text>
            </g>
          )}
        </g>
      </g>
    </g>
  );
});
