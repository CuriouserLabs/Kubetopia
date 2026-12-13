import type { BlueprintLayout, Wire } from "@/lib/diagram/layout";
import type { BlueprintModel } from "@/lib/diagram/model";

/**
 * Background wiring, drawn before the panels so they sit on top:
 * kubelet heartbeats up to the api-server, image pulls from the registry,
 * and the kubectl line. Flow is drawn with animated dashes (CSS), so
 * `prefers-reduced-motion` can freeze it.
 */
export function BackWires({ layout, model }: { layout: BlueprintLayout; model: BlueprintModel }) {
  return (
    <g className="bp-wires-back">
      {layout.nodes.map((n) => {
        const node = model.workers.find((w) => w.name === n.name);
        const alive = node?.ready ?? false;
        return (
          <path key={`hb-${n.name}`} d={n.heartbeat} className={`bp-wire bp-heartbeat ${alive ? "" : "bp-heartbeat--down"}`}>
            <title>{alive ? `kubelet on ${n.name} is posting status to the api-server` : `kubelet on ${n.name} stopped posting status`}</title>
          </path>
        );
      })}
      {layout.wires.registryBeams.map((b) => (
        <path key={`reg-${b.node}`} d={b.d} className={`bp-wire bp-pull ${b.failed ? "bp-pull--failed" : ""}`} />
      ))}
    </g>
  );
}

/** Traffic arcs from the town into each Service; faster when healthier. */
export function TrafficArcs({ layout, model }: { layout: BlueprintLayout; model: BlueprintModel }) {
  return (
    <g className="bp-wires-traffic">
      {layout.services.map((box, i) => {
        const s = model.services[i];
        const speed = s.health > 0 ? 2.6 - s.health * 1.8 : 0;
        return (
          <path
            key={`tr-${box.name}`}
            d={box.traffic}
            className={`bp-wire bp-traffic ${s.health > 0 ? "" : "bp-traffic--idle"}`}
            style={speed ? { animationDuration: `${speed.toFixed(2)}s` } : undefined}
          />
        );
      })}
    </g>
  );
}

/** The kubectl line, drawn over the control-plane panel into the api-server. */
export function KubectlWire({ layout }: { layout: BlueprintLayout }) {
  const api = layout.organs.apiserver;
  const r = layout.organs.r;
  return (
    <g className="bp-wires-kubectl">
      <path d={layout.wires.kubectl} className="bp-wire bp-kubectl-line" />
      <circle cx={api.x + r * 0.72} cy={api.y - r * 0.72} r={3.5} className="bp-port" />
    </g>
  );
}

/** Selector wires from each Service down to the pods it selects. Drawn over
 *  the node cards (under the pods) so every connection is visible end to end. */
export function SelectorWires({ layout, spot }: { layout: BlueprintLayout; spot: { pods: string[]; service: string | null } | null }) {
  const lit = (w: Wire) => !spot || (spot.service ? w.service === spot.service : w.pod !== null && spot.pods.includes(w.pod));
  return (
    <g className="bp-wires-svc">
      {layout.wires.selectors.map((w) => (
        <g key={w.id} className={lit(w) ? "" : "bp-dim"}>
          <path d={w.d} className={`bp-wire bp-select bp-select--${w.state}`} />
          {w.marker && w.state === "port" && (
            <g transform={`translate(${w.marker.x} ${w.marker.y})`} className="bp-marker">
              <circle r={7} fill="#450a0a" stroke="#f87171" strokeWidth={1.5} />
              <line x1={-3.5} y1={0} x2={3.5} y2={0} stroke="#fca5a5" strokeWidth={2} strokeLinecap="round" />
              <title>Connection refused: the Service forwards to a port the app does not listen on</title>
            </g>
          )}
          {w.marker && w.state === "dead" && (
            <g transform={`translate(${w.marker.x} ${w.marker.y})`} className="bp-marker">
              <text y={4} textAnchor="middle" className="bp-t-count bp-t-bad">
                ∅
              </text>
              <title>The selector matches no pod: this Service has nowhere to send traffic</title>
            </g>
          )}
        </g>
      ))}
    </g>
  );
}
