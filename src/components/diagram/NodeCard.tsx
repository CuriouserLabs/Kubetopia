import { memo } from "react";
import { EVICT_AFTER } from "@curiouserlabs/kube-engine";
import type { NodeBox } from "@/lib/diagram/layout";
import { BP } from "@/lib/diagram/palette";
import { fit, sameValue } from "./svgText";

interface Props {
  box: NodeBox;
  ready: boolean;
  cordoned: boolean;
  cpuRequested: number;
  cpuCap: number;
  memRequested: number;
  memCap: number;
  silentFor: number | null;
  evictIn: number | null;
  pressure: "cpu" | "memory" | null;
  podCount: number;
}

/** Rounded-top path for the card's "lid" strip. */
function lidPath(x: number, y: number, w: number, h: number, r: number) {
  return `M${x},${y + h} V${y + r} A${r},${r} 0 0 1 ${x + r},${y} H${x + w - r} A${r},${r} 0 0 1 ${x + w},${y + r} V${y + h} Z`;
}

/** Room for "cpu req" / "mem req" (7 chars of 11px mono) before the bar. */
const METER_LABEL_W = 50;

/** The "kubelet" tag at the top of the card: 7 chars of 9px mono, plus padding. */
const KUBELET_W = 52;

/** What the node's pods REQUEST, against allocatable: the scheduler's view, not live usage. */
function Meter({ x, y, w, label, resource, requested, cap, unit, hot }: { x: number; y: number; w: number; label: string; resource: string; requested: number; cap: number; unit: string; hot: boolean }) {
  const pct = cap > 0 ? Math.min(1, requested / cap) : 0;
  const tone = hot ? "bad" : pct > 0.8 ? "warn" : "ok";
  const barX = x + METER_LABEL_W;
  const barW = Math.max(20, w - METER_LABEL_W);
  return (
    <g>
      <title>{`${resource} requests: ${requested}${unit} of ${cap}${unit} allocatable`}</title>
      <text x={x} y={y + 4} className="bp-t-small">
        {label}
      </text>
      <rect x={barX} y={y - 3} width={barW} height={7} rx={3.5} className="bp-meter__track" />
      <rect x={barX} y={y - 3} width={Math.max(pct > 0 ? 7 : 0, barW * pct)} height={7} rx={3.5} className={`bp-meter__fill bp-meter__fill--${tone}`} />
      <text x={barX + barW} y={y + 17} textAnchor="end" className="bp-t-tiny">
        {requested}/{cap}
        {unit}
      </text>
    </g>
  );
}

export const NodeCard = memo(function NodeCard(p: Props) {
  const { box } = p;
  const down = !p.ready;
  const state = down ? "NotReady" : p.cordoned ? "SchedulingDisabled" : "Ready";
  const metersY = box.y + 46 + 12;
  const half = (box.w - 28 - 16) / 2;
  return (
    <g
      className={`bp-node bp-inspectable ${down ? "bp-node--down" : ""} ${p.cordoned ? "bp-node--cordoned" : ""}`}
      data-inspect={`node/${box.name}`}
      tabIndex={0}
      role="img"
      aria-label={`node ${box.name}: ${state}, ${p.podCount} pod${p.podCount === 1 ? "" : "s"}${
        down
          ? `, kubelet silent ${p.silentFor ?? 0}s, pods evicted after ${EVICT_AFTER}s`
          : `, CPU requests ${p.cpuRequested}m of ${p.cpuCap}m allocatable, memory requests ${p.memRequested}Mi of ${p.memCap}Mi allocatable`
      }`}
      aria-describedby="bp-tip"
    >
      {down && <rect x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} rx={20} className="bp-node__alarm" filter="url(#bp-glow-soft)" />}
      <rect x={box.x} y={box.y + 5} width={box.w} height={box.h} rx={16} className="bp-panel__shadow" />
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={16} className="bp-node__body" />
      <path d={lidPath(box.x, box.y, box.w, 10, 16)} className="bp-node__lid" />
      {p.cordoned && <rect x={box.x + 2.5} y={box.y + 2.5} width={box.w - 5} height={box.h - 5} rx={14} className="bp-node__hazard" stroke="url(#bp-hazard)" />}

      {/* The node's agent, where its heartbeat wire leaves for the api-server.
          Inside the card, so effect chips above the edge never cover it. */}
      <g className="bp-node__kubelet">
        <title>{down ? `kubelet on ${box.name}: not responding` : `kubelet on ${box.name}: starts and stops this node's pods, and posts its status to the api-server`}</title>
        <rect x={box.x + box.w / 2 - KUBELET_W / 2} y={box.y + 3} width={KUBELET_W} height={13} rx={6.5} />
        <text x={box.x + box.w / 2} y={box.y + 12.5} textAnchor="middle">
          kubelet
        </text>
      </g>

      {/* header: rack icon, name, state, LED */}
      <g transform={`translate(${box.x + 14} ${box.y + 18})`} className="bp-node__rack">
        <rect width={14} height={16} rx={3} />
        <line x1={3} y1={5.5} x2={11} y2={5.5} />
        <line x1={3} y1={10.5} x2={11} y2={10.5} />
      </g>
      <text x={box.x + 36} y={box.y + 31} className="bp-t-node">
        {fit(box.name, box.w - 36 - 130, 14)}
      </text>
      <text x={box.x + box.w - 30} y={box.y + 31} textAnchor="end" className={`bp-t-small ${down ? "bp-t-bad" : p.cordoned ? "bp-t-warn" : "bp-t-ok"}`}>
        {down ? "🔥 NotReady" : p.cordoned ? "🚧 cordoned" : "Ready"}
      </text>
      <circle cx={box.x + box.w - 18} cy={box.y + 27} r={5} className={`bp-led ${down ? "bp-led--bad" : p.cordoned ? "bp-led--warn" : "bp-led--ok"}`} />

      {down ? (
        <text x={box.x + 14} y={metersY + 4} className="bp-t-small bp-t-bad">
          {fit(
            `kubelet silent ${p.silentFor ?? 0}s · ${p.evictIn === 0 ? "evicting pods" : `evict in ${p.evictIn}s`}`,
            box.w - 28,
            11
          )}
        </text>
      ) : (
        <>
          <Meter x={box.x + 14} y={metersY} w={half} label="cpu req" resource="CPU" requested={p.cpuRequested} cap={p.cpuCap} unit="m" hot={p.pressure === "cpu"} />
          <Meter x={box.x + 14 + half + 16} y={metersY} w={half} label="mem req" resource="Memory" requested={p.memRequested} cap={p.memCap} unit="Mi" hot={p.pressure === "memory"} />
        </>
      )}

      {p.podCount === 0 && (
        <text x={box.x + box.w / 2} y={box.y + box.h - 22} textAnchor="middle" className="bp-t-empty">
          {down ? "" : "no pods"}
        </text>
      )}
      <line x1={box.x + 12} x2={box.x + box.w - 12} y1={box.y + 46 + 32} y2={box.y + 46 + 32} stroke={BP.panelBorder} strokeDasharray="2 4" />
    </g>
  );
}, sameValue);
