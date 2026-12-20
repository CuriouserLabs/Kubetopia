"use client";

import type { ReactNode } from "react";
import { hexPoints, type Rect } from "@/lib/diagram/geometry";
import { podVisual } from "@/lib/diagram/palette";
import type { PodPhase } from "@curiouserlabs/kube-engine";
import { useViewStore } from "@/store/viewStore";

const PHASES: { phase: PodPhase; ready: boolean; text: string }[] = [
  { phase: "Running", ready: true, text: "Running, Ready" },
  { phase: "Running", ready: false, text: "Running, not Ready" },
  { phase: "Pending", ready: false, text: "Pending (queue)" },
  { phase: "ContainerCreating", ready: false, text: "ContainerCreating" },
  { phase: "CrashLoopBackOff", ready: false, text: "CrashLoopBackOff" },
  { phase: "ImagePullBackOff", ready: false, text: "ImagePullBackOff" },
  { phase: "CreateContainerConfigError", ready: false, text: "ConfigError" },
  { phase: "Terminating", ready: false, text: "Terminating" },
  { phase: "Unknown", ready: false, text: "Unknown (node lost)" },
];

const HEX = hexPoints(0, 0, 8);

function Swatch({ children, w = 22 }: { children: ReactNode; w?: number }) {
  return (
    <svg className="bp-legend__swatch" width={w} height={18} viewBox={`${-w / 2} -9 ${w} 18`} aria-hidden>
      {children}
    </svg>
  );
}

function Wire({ className }: { className: string }) {
  return (
    <Swatch w={34}>
      <path d="M-15,0 L15,0" className={`bp-wire ${className}`} />
    </Swatch>
  );
}

function Dot({ tone }: { tone: string }) {
  return (
    <Swatch>
      <circle r={4.5} className={`bp-legend__dot bp-tone--${tone}`} />
    </Swatch>
  );
}

function Item({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li>
      {icon}
      <span>{children}</span>
    </li>
  );
}

/**
 * What the Blueprint's colours, shapes and wires mean. A small HTML control
 * placed in a slot the layout reserves beside the events ticker; the panel
 * opens upward. Its open state is remembered across visits.
 */
export function Legend({ box, scale, stageW }: { box: Rect; scale: number; stageW: number }) {
  const open = useViewStore((s) => s.legendOpen);
  const setOpen = useViewStore((s) => s.setLegendOpen);
  const style = { left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale, "--stage-w": `${stageW}px` } as React.CSSProperties;
  return (
    <div className="bp-legend" style={style}>
      <button type="button" className="bp-legend__btn" aria-expanded={open} aria-controls="bp-legend-panel" onClick={() => setOpen(!open)}>
        <span aria-hidden>🗺️</span> Legend <span aria-hidden className="bp-legend__chev">{open ? "▾" : "▴"}</span>
      </button>
      {open && (
        <div id="bp-legend-panel" className="bp-legend__panel" role="region" aria-label="Blueprint legend">
          <div>
            <h3>Pods (fill = phase)</h3>
            <ul>
              {PHASES.map((p) => (
                <Item
                  key={p.text}
                  icon={
                    <Swatch>
                      <polygon points={HEX} fill={podVisual(p.phase, p.ready).color} stroke="#0b1630" strokeWidth={1.5} />
                    </Swatch>
                  }
                >
                  {p.text}
                </Item>
              ))}
            </ul>
          </div>
          <div>
            <h3>Objects</h3>
            <ul>
              <Item icon={<Swatch><polygon points={HEX} fill="#22c55e" stroke="#f9a8d4" strokeWidth={2} /></Swatch>}>
                Pod. Ring and letters = its Deployment
              </Item>
              <Item icon={<span className="bp-legend__glyph bp-legend__glyph--ok">✓</span>}>Ready: passes its readiness probe</Item>
              <Item icon={<span className="bp-legend__glyph bp-legend__glyph--bad">↻3</span>}>Container restarts</Item>
              <Item icon={<span className="bp-legend__chip bp-legend__chip--node" />}>Node. 🔥 NotReady, 🚧 cordoned</Item>
              <Item icon={<span className="bp-legend__kubelet">kubelet</span>}>
                Kubelet: the node&apos;s agent. Starts and stops its pods, and sends the heartbeat. Red = not responding
              </Item>
              <Item
                icon={
                  <Swatch>
                    <rect x={-10} y={-3.5} width={20} height={7} rx={3.5} className="bp-meter__track" />
                    <rect x={-10} y={-3.5} width={12} height={7} rx={3.5} className="bp-meter__fill bp-meter__fill--ok" />
                  </Swatch>
                }
              >
                Node meters: CPU / memory <b>requested</b> by its pods, of allocatable. The scheduler places pods by requests, not live usage
              </Item>
              <Item icon={<span className="bp-legend__chip bp-legend__chip--svc" />}>Service: selector, port → targetPort, endpoints</Item>
              <Item icon={<span className="bp-legend__pips"><i className="bp-legend__pip--ok" /><i className="bp-legend__pip--bad" /><i /></span>}>
                Deployment replicas: ready, failing, missing
              </Item>
              <Item icon={<span className="bp-legend__glyph">📜🔐</span>}>ConfigMap / Secret (dashed red = missing)</Item>
            </ul>
          </div>
          <div>
            <h3>Wires</h3>
            <ul>
              <Item icon={<Wire className="bp-select--serving" />}>Service → pod, serving traffic</Item>
              <Item icon={<Wire className="bp-select--port" />}>Wrong targetPort: refused</Item>
              <Item icon={<Wire className="bp-select--waiting" />}>Selected, but not Ready yet</Item>
              <Item icon={<span className="bp-legend__glyph bp-legend__glyph--bad">∅</span>}>Selector matches no pod</Item>
              <Item icon={<Wire className="bp-heartbeat" />}>Kubelet heartbeat (red = silent)</Item>
              <Item icon={<Wire className="bp-pull" />}>Image pull (violet = failed)</Item>
            </ul>
          </div>
          <div>
            <h3>Your commands</h3>
            <ul>
              <Item icon={<Dot tone="sky" />}>Read: api-server → etcd and back</Item>
              <Item icon={<Dot tone="amber" />}>Write: stored in etcd (✎), then the cluster reacts</Item>
              <Item icon={<Dot tone="red" />}>Refused by the api-server, or never sent</Item>
            </ul>
            <p className="bp-legend__hint">Hover, tap or Tab to any object for its details. Esc hides the card.</p>
          </div>
        </div>
      )}
    </div>
  );
}
